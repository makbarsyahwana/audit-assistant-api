import { randomUUID } from 'crypto';
import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BaseMessage,
  HumanMessage,
  RemoveMessage,
  SystemMessage,
} from '@langchain/core/messages';
import { buildAuditQueryGraph } from '../agents/audit-query.graph';
import { getCheckpointer } from '../memory/checkpointer';
import { getMemoryStore } from '../memory/store';
import {
  ChatModelLike,
  SUMMARY_PREFIX,
  planTrim,
  summarizeDropped,
} from '../memory/conversation';
import { buildChatModel } from '../config/model-tiers.config';
import { PolicyService } from '../policy/policy.service';
import { AuthUser } from '../policy/casl-ability.factory';
import { RagClientService } from '../rag-client/rag-client.service';
import { AgentService } from '../agent/agent.service';
import { engineHttpException, failureReason } from '../rag-client/engine-error';
import { AuditTrailService } from '../audit-trail/audit-trail.service';
import { QueryDto } from './dto/query.dto';
import { buildAgenticTrace } from './dto/response.dto';
import { RetrievalScopeService } from './retrieval-scope.service';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private compiledGraph: any = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly policyService: PolicyService,
    private readonly ragClient: RagClientService,
    private readonly auditTrailService: AuditTrailService,
    private readonly retrievalScopeService: RetrievalScopeService,
    private readonly agentService: AgentService,
  ) {}

  private async getCompiledGraph() {
    if (this.compiledGraph) {
      return this.compiledGraph;
    }

    const dbUrl = this.configService.get<string>('database.url');
    if (!dbUrl) {
      throw new Error('DATABASE_URL is not configured');
    }

    const checkpointer = await getCheckpointer(dbUrl);
    const store = await getMemoryStore(dbUrl);

    const graph = buildAuditQueryGraph(this.ragClient, this.auditTrailService);
    this.compiledGraph = graph.compile({
      checkpointer,
      store,
    });

    this.logger.log('AuditQueryGraph compiled with checkpointer and store');
    return this.compiledGraph;
  }

  async query(dto: QueryDto, user: AuthUser) {
    // 0. A personal Claude sign-in behind the chat is for its owner only.
    const signinReason = await this.agentService.chatOwnerOnlyReason(user);
    if (signinReason) throw new ForbiddenException(signinReason);

    // 1. Pre-check engagement access
    await this.policyService.checkEngagementAccess(user, dto.engagementId);

    // 2. Get allowed engagements for policy node
    const { engagementIds } = await this.policyService.getEngagementFilters(
      user.id,
      user.role,
    );

    // 3. Prepare thread_id (for multi-turn conversation)
    const threadId = dto.threadId || randomUUID();
    const runId = randomUUID();

    // 4. Get compiled graph
    const compiledGraph = await this.getCompiledGraph();

    // 5. Invoke the agent graph
    this.logger.log(
      `Invoking AuditQueryGraph: runId=${runId}, threadId=${threadId}`,
    );

    const inputMessages = [new HumanMessage(dto.query)];
    const retrievalScope = await this.retrievalScopeService.resolve(dto);
    const ragFilters =
      this.retrievalScopeService.buildRagFilters(retrievalScope);

    // State before this run, to separate this question's Deep Analysis
    // trace from earlier turns kept in the thread checkpoint.
    const before = await compiledGraph
      .getState({ configurable: { thread_id: threadId } })
      .then((snapshot: { values?: Record<string, any> }) => snapshot?.values)
      .catch(() => undefined);

    const startedAt = Date.now();
    let result: Awaited<ReturnType<typeof compiledGraph.invoke>>;
    try {
      result = await compiledGraph.invoke(
        {
          messages: inputMessages,
          query: dto.query,
          userId: user.id,
          engagementId: dto.engagementId,
          userRole: user.role,
          allowedEngagementIds: engagementIds,
          mode: dto.mode || 'audit',
          forceDeepAnalysis: dto.forceDeepAnalysis || false,
          includeGlobal: retrievalScope.includeGlobal,
          knowledgeSourceIds: dto.knowledgeSourceIds || [],
          jurisdictions: retrievalScope.jurisdictions || [],
          ragFilters,
          runId,
          threadId,
        },
        {
          configurable: {
            thread_id: threadId,
          },
        },
      );
    } catch (err) {
      const httpErr = engineHttpException(err);
      if (!httpErr) throw err;
      // Every query is logged for compliance, including the ones the engine
      // rejected (prompt injection) or could not answer (kill switch, LLM
      // outage). These never reach logAuditTrail inside the graph.
      await this.auditTrailService
        .logQuery({
          userId: user.id,
          engagementId: dto.engagementId,
          queryText: dto.query,
          responseText: '',
          latencyMs: Date.now() - startedAt,
          runId,
          threadId,
          confidence: 0,
          explanation: httpErr.message,
          abstained: true,
          abstainReason: failureReason(httpErr),
        })
        .catch((logErr) =>
          this.logger.error(`Could not log failed query ${runId}: ${logErr}`),
        );
      this.logger.warn(
        `Query ${runId} failed: ${httpErr.getStatus()} ${httpErr.message}`,
      );
      throw httpErr;
    }

    // 5b. Keep the saved thread bounded: fold old turns into a summary.
    if (result.messages && result.messages.length > 0) {
      await this.compactThread(compiledGraph, threadId, result.messages);
    }

    // 6. Build response
    return {
      answer: result.answer || '',
      citations: result.citations || [],
      confidence: result.confidence || 0,
      explanation: result.explanation || '',
      abstained: Boolean(result.abstained),
      abstainReason: result.abstainReason || undefined,
      complexity: result.complexity,
      agenticTrace: buildAgenticTrace(result, before),
      runId,
      threadId,
    };
  }

  /**
   * When a thread passes the trim limits, summarize the dropped turns with
   * the small-tier model and replace them in the checkpoint with a single
   * summary message. If summarization fails the turns are still dropped
   * (plain trimming), so a thread can never grow without bound.
   */
  async compactThread(
    compiledGraph: {
      updateState: (config: unknown, values: unknown) => Promise<unknown>;
    },
    threadId: string,
    messages: BaseMessage[],
    model?: ChatModelLike,
  ): Promise<void> {
    const { trimmed, drop, previousSummary } = planTrim(messages, {
      maxTurns: 20,
      maxTokens: 8000,
    });
    if (!trimmed || drop.length === 0) return;

    let summary: string | undefined;
    try {
      // Built inside the try: a missing model key must not fail the chat turn.
      const llm = model ?? buildChatModel('small', 0);
      summary = await summarizeDropped(drop, previousSummary, llm);
    } catch (err) {
      this.logger.warn(
        `Summarizing thread ${threadId} failed, trimming without summary: ${
          err instanceof Error ? err.message : err
        }`,
      );
    }

    const removals = drop
      .filter((m) => m.id)
      .map((m) => new RemoveMessage({ id: m.id as string }));
    await compiledGraph.updateState(
      { configurable: { thread_id: threadId } },
      {
        messages: [
          ...removals,
          ...(summary
            ? [new SystemMessage(`${SUMMARY_PREFIX}${summary}`)]
            : []),
        ],
      },
    );
    this.logger.log(
      `Compacted thread ${threadId}: dropped ${removals.length} messages${
        summary ? ' into a summary' : ''
      }`,
    );
  }
}
