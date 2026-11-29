import { Logger } from '@nestjs/common';
import { AuditQueryStateType } from '../state/audit-query.state';
import { buildChatModel } from '../config/model-tiers.config';
import { ChatModelLike, condenseQuery } from '../memory/conversation';

const logger = new Logger('ContextualizeNode');

/**
 * Contextualize node — turns a follow-up ("what about the second control?")
 * into a standalone question before retrieval, using earlier turns and the
 * thread summary. First questions pass through with no LLM call.
 *
 * Graph position: policyCheck → contextualize → queryRouter
 */
export function createContextualizeNode(
  modelFactory: () => ChatModelLike = () => buildChatModel('small', 0),
) {
  return async function contextualizeNode(
    state: AuditQueryStateType,
  ): Promise<Partial<AuditQueryStateType>> {
    const startedAt = new Date().toISOString();
    const original = state.query;

    let query = original;
    let rewritten = false;
    let error: string | undefined;
    try {
      ({ query, rewritten } = await condenseQuery(original, state.messages, {
        invoke: (messages) => modelFactory().invoke(messages),
      }));
    } catch (err) {
      // Rewriting is an improvement, not a requirement: answer the question as asked.
      error = err instanceof Error ? err.message : 'rewrite failed';
      logger.warn(
        `Follow-up rewrite failed, using the original question: ${error}`,
      );
    }

    return {
      query,
      originalQuery: original,
      agentSteps: [
        {
          node: 'contextualize',
          startedAt,
          completedAt: new Date().toISOString(),
          metadata: {
            rewritten,
            ...(rewritten ? { standaloneQuery: query } : {}),
            ...(error ? { error } : {}),
          },
        },
      ],
    };
  };
}
