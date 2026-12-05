import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateQueryLogInput {
  userId: string;
  engagementId: string;
  queryText: string;
  retrievalMode?: string;
  responseText?: string;
  latencyMs?: number;
  runId?: string;
  agentGraph?: string;
  agentSteps?: Record<string, unknown>[];
  confidence?: number;
  explanation?: string;
  abstained?: boolean;
  abstainReason?: string;
  threadId?: string;
  citations?: unknown[];
}

/** Filters shared by the query-log list and export. */
export interface QueryLogFilter {
  engagementId?: string;
  /** When set, results are limited to these engagements (non-admin callers). */
  allowedEngagementIds?: string[];
  userId?: string;
  /** true = only unanswered questions, false = only answered ones. */
  abstained?: boolean;
}

export interface CreateRetrievalEventInput {
  queryLogId: string;
  chunkId: string;
  documentId: string;
  score: number;
  retrievalType: string;
}

@Injectable()
export class AuditTrailService {
  constructor(private readonly prisma: PrismaService) {}

  async logQuery(input: CreateQueryLogInput) {
    return this.prisma.queryLog.create({
      data: {
        userId: input.userId,
        engagementId: input.engagementId,
        queryText: input.queryText,
        retrievalMode: input.retrievalMode,
        responseText: input.responseText,
        latencyMs: input.latencyMs,
        runId: input.runId,
        agentGraph: input.agentGraph,
        agentSteps: input.agentSteps as any,
        confidence: input.confidence,
        explanation: input.explanation,
        abstained: input.abstained ?? false,
        abstainReason: input.abstainReason || null,
        threadId: input.threadId || null,
        citations: (input.citations as any) ?? undefined,
      },
    });
  }

  /** Build the Prisma where clause for query-log list and export. */
  private buildQueryWhere(filter: QueryLogFilter): Record<string, unknown> {
    const where: Record<string, unknown> = {};
    if (filter.allowedEngagementIds) {
      where.engagementId = filter.engagementId
        ? filter.allowedEngagementIds.includes(filter.engagementId)
          ? filter.engagementId
          : { in: [] }
        : { in: filter.allowedEngagementIds };
    } else if (filter.engagementId) {
      where.engagementId = filter.engagementId;
    }
    if (filter.userId) where.userId = filter.userId;
    if (filter.abstained !== undefined) where.abstained = filter.abstained;
    return where;
  }

  async logRetrievalEvents(events: CreateRetrievalEventInput[]) {
    return this.prisma.retrievalEvent.createMany({
      data: events,
    });
  }

  async findQueries(
    params: QueryLogFilter & {
      page?: number;
      limit?: number;
    },
  ) {
    const { page = 1, limit = 20 } = params;
    const skip = (page - 1) * limit;
    const where = this.buildQueryWhere(params);

    const [data, total] = await Promise.all([
      this.prisma.queryLog.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true } },
          engagement: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.queryLog.count({ where }),
    ]);

    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /** Compliance events (engagement transitions etc.), newest first. */
  async findEvents(
    params: Pick<
      QueryLogFilter,
      'engagementId' | 'allowedEngagementIds' | 'userId'
    > & {
      page?: number;
      limit?: number;
    },
  ) {
    const { page = 1, limit = 50 } = params;
    const where = this.buildQueryWhere(params);
    const [data, total] = await Promise.all([
      this.prisma.auditEvent.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true } },
          engagement: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.auditEvent.count({ where }),
    ]);
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findQueryById(id: string) {
    const queryLog = await this.prisma.queryLog.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true, email: true } },
        engagement: { select: { id: true, name: true } },
        retrievalEvents: true,
      },
    });
    if (!queryLog) {
      throw new NotFoundException(`QueryLog ${id} not found`);
    }
    return queryLog;
  }

  async exportQueries(
    params: QueryLogFilter & {
      format?: 'json' | 'csv';
    },
  ) {
    const where = this.buildQueryWhere(params);

    const logs = await this.prisma.queryLog.findMany({
      where,
      include: {
        user: { select: { id: true, name: true, email: true } },
        engagement: { select: { id: true, name: true } },
        retrievalEvents: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (params.format === 'csv') {
      return this.toCsv(logs);
    }
    return logs;
  }

  private toCsv(logs: any[]): string {
    const headers = [
      'id',
      'user_email',
      'engagement_name',
      'query_text',
      'retrieval_mode',
      'response_text',
      'latency_ms',
      'confidence',
      'abstained',
      'abstain_reason',
      'run_id',
      'created_at',
    ];

    const rows = logs.map((log) =>
      [
        log.id,
        log.user?.email || '',
        log.engagement?.name || '',
        `"${(log.queryText || '').replace(/"/g, '""')}"`,
        log.retrievalMode || '',
        `"${(log.responseText || '').replace(/"/g, '""')}"`,
        log.latencyMs ?? '',
        log.confidence ?? '',
        log.abstained ? 'true' : 'false',
        log.abstainReason || '',
        log.runId || '',
        log.createdAt?.toISOString() || '',
      ].join(','),
    );

    return [headers.join(','), ...rows].join('\n');
  }
}
