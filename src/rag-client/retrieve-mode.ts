import { Logger } from '@nestjs/common';

const logger = new Logger('RetrieveMode');

/** Values accepted by the RAG engine `RetrievalMode` enum (JSON body on `POST /retrieve/`). */
export const RAG_RETRIEVAL_MODES = [
  'vector',
  'fulltext',
  'graph',
  'hybrid',
  'entity_vector',
  'graph_vector_fulltext',
  'auto',
] as const;

export type RagRetrievalMode = (typeof RAG_RETRIEVAL_MODES)[number];

/** Map legacy / router aliases to engine enum strings. */
const MODE_ALIASES: Record<string, RagRetrievalMode> = {
  graph_vector: 'graph_vector_fulltext',
};

export function normalizeRagRetrievalMode(mode?: string): RagRetrievalMode {
  const raw = (mode || 'hybrid').trim();
  const mapped = MODE_ALIASES[raw] ?? (raw as RagRetrievalMode);
  if ((RAG_RETRIEVAL_MODES as readonly string[]).includes(mapped)) {
    return mapped as RagRetrievalMode;
  }
  logger.warn(`Unknown retrieval mode "${raw}" — falling back to hybrid`);
  return 'hybrid';
}
