import {
  normalizeRagRetrievalMode,
  RAG_RETRIEVAL_MODES,
  RagRetrievalMode,
} from './retrieve-mode';

describe('normalizeRagRetrievalMode', () => {
  it.each(RAG_RETRIEVAL_MODES)(
    'passes through engine mode %s',
    (m: RagRetrievalMode) => {
      expect(normalizeRagRetrievalMode(m)).toBe(m);
    },
  );

  it('defaults empty/undefined to hybrid', () => {
    expect(normalizeRagRetrievalMode()).toBe('hybrid');
    expect(normalizeRagRetrievalMode('')).toBe('hybrid');
  });

  it('maps graph_vector alias to graph_vector_fulltext', () => {
    expect(normalizeRagRetrievalMode('graph_vector')).toBe(
      'graph_vector_fulltext',
    );
  });

  it('falls back to hybrid for unknown strings', () => {
    expect(normalizeRagRetrievalMode('not-a-mode')).toBe('hybrid');
  });
});
