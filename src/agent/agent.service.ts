import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { AuditTrailService } from '../audit-trail/audit-trail.service';
import { ABSTAIN_REASONS } from '../constants/rag.constants';
import { AuthUser } from '../policy/casl-ability.factory';
import { PolicyService } from '../policy/policy.service';
import { engineHttpException } from '../rag-client/engine-error';
import { RagClientService } from '../rag-client/rag-client.service';
import { AgentQueryDto } from './dto/agent-query.dto';

export interface AgentStatus {
  enabled: boolean;
  reason?: string;
  authMode?: 'subscription' | 'api_key';
  model?: string;
  /** The main chat's model tiers also run on the Claude Code sign-in. */
  chatOnClaudeSignin?: boolean;
}

const CHAT_SIGNIN_CACHE_MS = 30_000;

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

/** Split an SSE buffer into complete `data:` events and the unfinished rest. */
export function parseSseEvents(buffer: string): {
  events: AgentEvent[];
  rest: string;
} {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: AgentEvent[] = [];
  for (const block of blocks) {
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      // A malformed event is relayed as-is and skipped for logging.
    }
  }
  return { events, rest };
}

/**
 * The research agent: a Claude agent in the RAG engine that searches the
 * engagement's documents with scoped, read-only tools. This service adds
 * what the engine cannot know: the signed-in user, engagement membership,
 * the owner-only rule for the Claude Code sign-in, and the audit trail.
 */
@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly ownerEmails: string[];

  constructor(
    private readonly rag: RagClientService,
    private readonly policy: PolicyService,
    private readonly auditTrail: AuditTrailService,
    config: ConfigService,
  ) {
    this.ownerEmails = config.get<string[]>('agent.ownerEmails', []);
  }

  async status(user: AuthUser): Promise<AgentStatus> {
    let engine: AgentStatus;
    try {
      engine = await this.rag.opsGet<AgentStatus>('/agent/status');
    } catch {
      return {
        enabled: false,
        reason: 'The document search service is unreachable.',
      };
    }
    if (!engine.enabled) return engine;
    const ownerReason = this.ownerOnlyReason(user, engine.authMode);
    return ownerReason
      ? { ...engine, enabled: false, reason: ownerReason }
      : engine;
  }

  /**
   * With the Claude Code sign-in ("subscription"), only the people in
   * AGENT_OWNER_EMAILS may use the agent. Returns why the user is refused.
   */
  ownerOnlyReason(user: AuthUser, authMode?: string): string | undefined {
    if (authMode !== 'subscription') return undefined;
    if (this.ownerEmails.length === 0) {
      return 'The research agent runs on a personal Claude Code sign-in. Set AGENT_OWNER_EMAILS to the owner’s email, or switch the engine to AGENT_AUTH_MODE=api_key.';
    }
    if (!this.ownerEmails.includes(user.email.toLowerCase())) {
      return 'The research agent currently runs on its owner’s personal Claude sign-in and is not available to other users.';
    }
    return undefined;
  }

  private chatSignin?: { value: boolean; at: number };

  /**
   * When the engine's chat tiers run on the Claude Code sign-in
   * (provider "claude_code"), chat is owner-only like the agent. Returns
   * why the user is refused, or undefined. Cached for 30 s.
   */
  async chatOwnerOnlyReason(user: AuthUser): Promise<string | undefined> {
    if (
      !this.chatSignin ||
      Date.now() - this.chatSignin.at > CHAT_SIGNIN_CACHE_MS
    ) {
      const engine = await this.rag
        .opsGet<AgentStatus>('/agent/status')
        .catch(() => undefined);
      this.chatSignin = {
        value: Boolean(engine?.chatOnClaudeSignin),
        at: Date.now(),
      };
    }
    if (!this.chatSignin.value) return undefined;
    if (!this.ownerEmails.includes(user.email.toLowerCase())) {
      return 'Chat currently runs on its owner’s personal Claude sign-in (local testing) and is not available to other users.';
    }
    return undefined;
  }

  /** Check access, then relay the engine's event stream to the client. */
  async stream(
    dto: AgentQueryDto,
    user: AuthUser,
    res: Response,
    onClose: (abort: () => void) => void,
  ): Promise<void> {
    const state = await this.status(user);
    if (!state.enabled) throw new ForbiddenException(state.reason);
    await this.policy.checkEngagementAccess(user, dto.engagementId);
    const { engagementIds } = await this.policy.getEngagementFilters(
      user.id,
      user.role,
    );

    const controller = new AbortController();
    onClose(() => controller.abort());
    const startedAt = Date.now();

    const upstream = await this.rag
      .openAgentStream(
        {
          question: dto.question,
          engagement_id: dto.engagementId,
          include_global: dto.includeGlobal ?? true,
          jurisdictions: dto.jurisdictions ?? [],
          session_id: dto.sessionId,
        },
        { userId: user.id, role: user.role, engagementIds },
        controller.signal,
      )
      .catch((err) => {
        throw engineHttpException({ isAxiosError: true, cause: err }) ?? err;
      });

    if (!upstream.ok || !upstream.body) {
      const data = await upstream.json().catch(() => ({}));
      throw (
        engineHttpException({
          isAxiosError: true,
          response: { status: upstream.status, data },
        }) ?? new Error(`Agent request failed: ${upstream.status}`)
      );
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let final: AgentEvent | undefined;
    let buffer = '';
    const decoder = new TextDecoder();
    const reader = upstream.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        res.write(text);
        const parsed = parseSseEvents(buffer + text);
        buffer = parsed.rest;
        for (const event of parsed.events) {
          if (event.type === 'done' || event.type === 'error') final = event;
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        this.logger.warn(`Agent stream interrupted: ${String(err)}`);
      }
    } finally {
      res.end();
    }

    await this.logRun(dto, user, final, Date.now() - startedAt);
  }

  /** Every agent question goes to the audit trail, answered or not. */
  private async logRun(
    dto: AgentQueryDto,
    user: AuthUser,
    final: AgentEvent | undefined,
    latencyMs: number,
  ): Promise<void> {
    const done = final?.type === 'done' ? final : undefined;
    const citations = (done?.citations as unknown[] | undefined) ?? [];
    const searches = (done?.searches as Record<string, unknown>[]) ?? [];
    const unanswered = !done || citations.length === 0;
    await this.auditTrail
      .logQuery({
        userId: user.id,
        engagementId: dto.engagementId,
        queryText: dto.question,
        retrievalMode: 'agent',
        responseText: (done?.answer as string) ?? '',
        latencyMs,
        runId: (done?.sessionId as string) ?? dto.sessionId,
        agentGraph: 'research-agent',
        agentSteps: searches,
        explanation: done
          ? `${done.turns} steps, ${searches.length} searches, ${citations.length} sources cited`
          : ((final?.message as string) ?? 'Stream ended without a result'),
        abstained: unanswered,
        abstainReason: unanswered
          ? done
            ? ABSTAIN_REASONS.NO_CITATIONS_LOW_CONFIDENCE
            : ABSTAIN_REASONS.SERVICE_UNAVAILABLE
          : undefined,
      })
      .catch((err) =>
        this.logger.error(`Could not log agent question: ${String(err)}`),
      );
  }
}
