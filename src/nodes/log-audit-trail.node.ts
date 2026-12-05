import { Logger } from '@nestjs/common';
import { AIMessage } from '@langchain/core/messages';
import { GLOBAL_ENGAGEMENT_ID } from '../constants/rag.constants';
import { AuditQueryStateType } from '../state/audit-query.state';
import {
  AuditTrailService,
  CreateRetrievalEventInput,
} from '../audit-trail/audit-trail.service';

const logger = new Logger('LogAuditTrailNode');

/**
 * Log audit trail node — persists the full agent trace to PostgreSQL.
 *
 * The AuditTrailService is injected via graph config at compile time.
 */
export function createLogAuditTrailNode(auditTrailService: AuditTrailService) {
  return async function logAuditTrailNode(
    state: AuditQueryStateType,
  ): Promise<Partial<AuditQueryStateType>> {
    const startedAt = new Date().toISOString();

    // Calculate latency from first to last agent step
    const steps = state.agentSteps;
    let latencyMs: number | undefined;
    if (steps.length > 0) {
      const firstStep = new Date(steps[0].startedAt).getTime();
      const lastStep = steps[steps.length - 1].completedAt
        ? new Date(steps[steps.length - 1].completedAt!).getTime()
        : Date.now();
      latencyMs = lastStep - firstStep;
    }

    const globalChunksInRetrieval = state.retrievedChunks.filter(
      (c) => c.engagementId === GLOBAL_ENGAGEMENT_ID,
    ).length;
    const globalChunksInCitations = state.citations.filter(
      (c) => c.engagementId === GLOBAL_ENGAGEMENT_ID,
    ).length;
    if (globalChunksInRetrieval > 0 || globalChunksInCitations > 0) {
      logger.log(
        JSON.stringify({
          event: 'audit.query.global_corpus',
          userId: state.userId,
          engagementId: state.engagementId,
          runId: state.runId,
          globalChunksInRetrieval,
          globalChunksInCitations,
          jurisdictions: state.jurisdictions ?? [],
        }),
      );
    }

    // A withheld answer is a corpus gap: record it so admins can list the
    // questions the documents (or the legal corpus) could not answer.
    if (state.abstained) {
      logger.log(
        JSON.stringify({
          event: 'audit.query.no_evidence',
          userId: state.userId,
          engagementId: state.engagementId,
          runId: state.runId,
          mode: state.mode,
          reason: state.abstainReason || 'unknown',
          chunksRetrieved: state.retrievedChunks.length,
          includeGlobal: state.includeGlobal,
          jurisdictions: state.jurisdictions ?? [],
        }),
      );
    }

    // Log the query
    const queryLog = await auditTrailService.logQuery({
      userId: state.userId,
      engagementId: state.engagementId,
      // Record what the user typed; a follow-up rewrite is kept in agentSteps.
      queryText: state.originalQuery || state.query,
      retrievalMode: state.retrievalMode,
      responseText: state.answer,
      latencyMs,
      runId: state.runId,
      agentGraph: 'AuditQueryGraph',
      agentSteps: state.agentSteps as any,
      confidence: state.confidence,
      explanation: state.explanation,
      abstained: state.abstained,
      abstainReason: state.abstainReason || undefined,
      threadId: state.threadId || undefined,
      citations: state.citations,
    });

    // Log retrieval events
    if (state.retrievedChunks.length > 0) {
      const events: CreateRetrievalEventInput[] = state.retrievedChunks.map(
        (chunk) => ({
          queryLogId: queryLog.id,
          chunkId: chunk.chunkId,
          documentId: chunk.documentId,
          score: chunk.score,
          retrievalType: state.retrievalMode,
        }),
      );
      await auditTrailService.logRetrievalEvents(events);
    }

    return {
      // Keep the answer in the thread so follow-up questions have context.
      ...(state.answer ? { messages: [new AIMessage(state.answer)] } : {}),
      agentSteps: [
        {
          node: 'logAuditTrail',
          startedAt,
          completedAt: new Date().toISOString(),
          metadata: { queryLogId: queryLog.id },
        },
      ],
    };
  };
}
