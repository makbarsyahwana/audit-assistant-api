import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PolicyService } from '../policy/policy.service';
import { AuthUser } from '../policy/casl-ability.factory';

export interface ChatThreadSummary {
  threadId: string;
  title: string;
  questions: number;
  startedAt: string;
  lastAt: string;
}

export interface ChatHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  runId?: string;
  citations?: unknown[];
  confidence?: number;
  explanation?: string;
  abstained?: boolean;
  abstainReason?: string;
}

const TITLE_CHARS = 80;
const MAX_THREADS = 50;
const MAX_LOGS_SCANNED = 2000;

/**
 * A user's own conversations in one engagement, rebuilt from the query log
 * (every question and answer is already logged there for the audit trail).
 */
@Injectable()
export class ChatHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: PolicyService,
  ) {}

  async listThreads(
    user: AuthUser,
    engagementId: string,
  ): Promise<ChatThreadSummary[]> {
    await this.policy.checkEngagementAccess(user, engagementId);
    const logs = await this.prisma.queryLog.findMany({
      where: { userId: user.id, engagementId, threadId: { not: null } },
      select: { threadId: true, queryText: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: MAX_LOGS_SCANNED,
    });

    const threads = new Map<string, ChatThreadSummary>();
    // Newest first: the last row seen per thread is its first question.
    for (const log of logs) {
      const id = log.threadId as string;
      const at = log.createdAt.toISOString();
      const existing = threads.get(id);
      if (!existing) {
        threads.set(id, {
          threadId: id,
          title: truncate(log.queryText),
          questions: 1,
          startedAt: at,
          lastAt: at,
        });
      } else {
        existing.questions += 1;
        existing.startedAt = at;
        existing.title = truncate(log.queryText);
      }
    }
    return [...threads.values()].slice(0, MAX_THREADS);
  }

  async getThread(
    user: AuthUser,
    engagementId: string,
    threadId: string,
  ): Promise<ChatHistoryMessage[]> {
    await this.policy.checkEngagementAccess(user, engagementId);
    // Only the caller's own conversation in this engagement.
    const logs = await this.prisma.queryLog.findMany({
      where: { userId: user.id, engagementId, threadId },
      orderBy: { createdAt: 'asc' },
    });
    if (logs.length === 0)
      throw new NotFoundException('Conversation not found');

    return logs.flatMap((log) => {
      const failed = !log.responseText && log.abstained;
      return [
        {
          role: 'user' as const,
          content: log.queryText,
          createdAt: log.createdAt.toISOString(),
        },
        {
          role: 'assistant' as const,
          // A failed request has no answer text; show why instead.
          content: failed ? (log.explanation ?? '') : (log.responseText ?? ''),
          createdAt: log.createdAt.toISOString(),
          runId: log.runId ?? undefined,
          citations: (log.citations as unknown[] | null) ?? [],
          confidence: log.confidence ?? 0,
          explanation: log.explanation ?? undefined,
          abstained: log.abstained,
          abstainReason: log.abstainReason ?? undefined,
        },
      ];
    });
  }
}

function truncate(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TITLE_CHARS
    ? `${flat.slice(0, TITLE_CHARS - 1)}…`
    : flat;
}
