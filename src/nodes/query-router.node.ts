import { AuditQueryStateType } from '../state/audit-query.state';
import { classifyRetrievalMode } from './retrieval-mode-classifier';

// ---------------------------------------------------------------------------
// Complexity classification heuristics
// ---------------------------------------------------------------------------

/**
 * Patterns that indicate a query requires multi-step reasoning, cross-document
 * analysis, or deep analytical work — i.e. "complex" queries best handled by
 * the agentic loop + RLM engine.
 */
const COMPLEX_PATTERNS: Array<{ pattern: RegExp; weight: number }> = [
  // Multi-document / cross-reference signals
  { pattern: /compar(e|ing|ison)/i, weight: 2 },
  { pattern: /across\s+(multiple|all|different)/i, weight: 2 },
  { pattern: /difference(s)?\s+between/i, weight: 2 },
  { pattern: /correlat(e|ion)/i, weight: 2 },

  // Analytical / reasoning signals
  { pattern: /analyz(e|ing|sis)/i, weight: 1.5 },
  { pattern: /evaluat(e|ing|ion)/i, weight: 1.5 },
  { pattern: /assess(ment|ing)?/i, weight: 1 },
  { pattern: /implication(s)?/i, weight: 1.5 },
  { pattern: /root\s+cause/i, weight: 2 },
  { pattern: /trend(s)?/i, weight: 1.5 },
  { pattern: /pattern(s)?/i, weight: 1 },

  // Multi-step / aggregation signals
  { pattern: /summariz(e|ing)/i, weight: 1.5 },
  { pattern: /consolidat(e|ing)/i, weight: 2 },
  { pattern: /how\s+many/i, weight: 1 },
  { pattern: /list\s+all/i, weight: 1.5 },
  { pattern: /step[- ]by[- ]step/i, weight: 2 },
  { pattern: /comprehensive/i, weight: 1.5 },

  // Gap / risk / compliance signals
  { pattern: /gap(s)?\s+(analysis|assessment)/i, weight: 2 },
  { pattern: /risk\s+(assessment|evaluation|analysis)/i, weight: 2 },
  { pattern: /compliance\s+(gap|status|matrix)/i, weight: 2 },
  { pattern: /remediat(e|ion)/i, weight: 1.5 },
  { pattern: /finding(s)?\s+(across|from\s+multiple)/i, weight: 2 },
];

/** Complexity score threshold above which a query is classified as complex. */
const COMPLEXITY_THRESHOLD = 3;

/**
 * Score a query's complexity based on weighted pattern matching.
 * Returns a numeric score; higher = more complex.
 */
function scoreComplexity(query: string): number {
  let score = 0;
  for (const { pattern, weight } of COMPLEX_PATTERNS) {
    if (pattern.test(query)) {
      score += weight;
    }
  }
  // Long queries with multiple sentences are more likely complex
  const sentenceCount = query.split(/[.?!;]/).filter((s) => s.trim()).length;
  if (sentenceCount >= 3) score += 1;
  if (query.length > 200) score += 1;
  return score;
}

// ---------------------------------------------------------------------------
// Node
// ---------------------------------------------------------------------------

/**
 * Query router node — classifies the user query to select retrieval mode
 * and determine complexity (simple vs complex).
 *
 * Modes: vector | fulltext | graph | graph_vector_fulltext | hybrid
 * Complexity: simple (existing path) | complex (agentic loop)
 */
export async function queryRouterNode(
  state: AuditQueryStateType,
): Promise<Partial<AuditQueryStateType>> {
  const startedAt = new Date().toISOString();

  const mode = classifyRetrievalMode(state.query);
  const complexityScore = scoreComplexity(state.query);
  // "Deep Analysis" in the UI forces the agentic path; it used to be ignored,
  // so only queries that happened to score as complex ever got it.
  const complexity: 'simple' | 'complex' =
    state.forceDeepAnalysis || complexityScore >= COMPLEXITY_THRESHOLD
      ? 'complex'
      : 'simple';

  return {
    retrievalMode: mode,
    complexity,
    agentSteps: [
      {
        node: 'queryRouter',
        startedAt,
        completedAt: new Date().toISOString(),
        metadata: {
          selectedMode: mode,
          complexity,
          complexityScore,
          forced: Boolean(state.forceDeepAnalysis),
          queryLength: state.query.length,
        },
      },
    ],
  };
}
