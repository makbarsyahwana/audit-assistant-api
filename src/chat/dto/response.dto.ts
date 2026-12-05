import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CitationResponse {
  @ApiProperty()
  chunkId: string;

  @ApiProperty()
  documentId: string;

  @ApiPropertyOptional({
    description:
      'Engagement that owns this citation; matches __global__ for shared-corpus hits.',
  })
  engagementId?: string;

  @ApiPropertyOptional()
  documentName?: string;

  @ApiPropertyOptional({
    description:
      'Authoritative source URL for documents harvested from public legal portals.',
  })
  sourceUrl?: string | null;

  @ApiPropertyOptional()
  pageNumber?: number;

  @ApiProperty()
  excerpt: string;
}

export class QueryResponse {
  @ApiProperty({ example: 'Based on ISO 27001 clause A.12.1...' })
  answer: string;

  @ApiProperty({ type: [CitationResponse] })
  citations: CitationResponse[];

  @ApiProperty({ example: 0.85 })
  confidence: number;

  @ApiProperty({ example: 'Generated using hybrid retrieval with 8 chunks.' })
  explanation: string;

  @ApiProperty({
    example: false,
    description:
      'True when the answer was withheld because the documents do not support one.',
  })
  abstained: boolean;

  @ApiPropertyOptional({
    example: 'no_chunks',
    description:
      'Why the answer was withheld: no_chunks | llm_refused | no_citations_low_confidence | guardrail_blocked | circuit_open | low_confidence',
  })
  abstainReason?: string;

  @ApiPropertyOptional({ enum: ['simple', 'complex'] })
  complexity?: 'simple' | 'complex';

  @ApiPropertyOptional({
    description:
      'Deep Analysis steps from this question only (planner, critic, RLM)',
  })
  agenticTrace?: AgenticTrace;

  @ApiProperty({ example: 'run-uuid' })
  runId: string;

  @ApiProperty({ example: 'thread-uuid' })
  threadId: string;
}

export interface AgenticTrace {
  agenticIterations: number;
  planningSteps: {
    action: string;
    reasoning: string;
    query: string;
    estimatedCompleteness: number;
    timestamp: string;
  }[];
  criticEvaluations: {
    sufficient: boolean;
    groundednessScore: number;
    completenessScore: number;
    reason: string;
    nextAction: string;
  }[];
  rlmIterations: number;
  rlmSubCalls: number;
  rlmTrace: { iteration: number; code: string; stdoutMeta: string }[];
}

type TraceState = Partial<
  Pick<
    AgenticTrace,
    | 'agenticIterations'
    | 'planningSteps'
    | 'criticEvaluations'
    | 'rlmIterations'
    | 'rlmSubCalls'
    | 'rlmTrace'
  >
> & { complexity?: 'simple' | 'complex' };

/**
 * The Deep Analysis trace for this question only. The thread checkpoint
 * keeps state between questions: planner and critic lists accumulate and
 * RLM fields keep their last value, so earlier turns are cut off using the
 * state from before this run.
 */
export function buildAgenticTrace(
  result: TraceState,
  before?: TraceState,
): AgenticTrace | undefined {
  if (result.complexity !== 'complex') return undefined;
  const rlmTrace = result.rlmTrace ?? [];
  const rlmIsNew =
    JSON.stringify(rlmTrace) !== JSON.stringify(before?.rlmTrace ?? []);
  return {
    agenticIterations: result.agenticIterations ?? 0,
    planningSteps: (result.planningSteps ?? []).slice(
      before?.planningSteps?.length ?? 0,
    ),
    criticEvaluations: (result.criticEvaluations ?? []).slice(
      before?.criticEvaluations?.length ?? 0,
    ),
    rlmIterations: rlmIsNew ? (result.rlmIterations ?? 0) : 0,
    rlmSubCalls: rlmIsNew ? (result.rlmSubCalls ?? 0) : 0,
    rlmTrace: rlmIsNew ? rlmTrace : [],
  };
}
