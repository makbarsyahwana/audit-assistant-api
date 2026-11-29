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

  @ApiProperty({ example: 'run-uuid' })
  runId: string;

  @ApiProperty({ example: 'thread-uuid' })
  threadId: string;
}
