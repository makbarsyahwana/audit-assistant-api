/** Reserved engagement id for the shared/global corpus (must match RAG engine config). */
export const GLOBAL_ENGAGEMENT_ID = '__global__';

/**
 * Why an answer was withheld. The first five come from the RAG engine
 * (`GenerateResponse.abstain_reason`); `low_confidence` is set by the guardrails node.
 */
export const ABSTAIN_REASONS = {
  NO_CHUNKS: 'no_chunks',
  LLM_REFUSED: 'llm_refused',
  NO_CITATIONS_LOW_CONFIDENCE: 'no_citations_low_confidence',
  GUARDRAIL_BLOCKED: 'guardrail_blocked',
  CIRCUIT_OPEN: 'circuit_open',
  LOW_CONFIDENCE: 'low_confidence',
  /** The engine refused the question (prompt-injection check). */
  QUERY_REJECTED: 'query_rejected',
  /** Kill switch, budget or LLM outage: no answer could be produced. */
  SERVICE_UNAVAILABLE: 'service_unavailable',
} as const;

export type AbstainReason =
  (typeof ABSTAIN_REASONS)[keyof typeof ABSTAIN_REASONS];
