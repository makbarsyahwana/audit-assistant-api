import { AuditQueryStateType } from '../state/audit-query.state';
import {
  RagClientService,
  RetrieveResponse,
  identityFromState,
} from '../rag-client/rag-client.service';

type RetrievedEntityRow = {
  entityId: string;
  name: string;
  type: string;
  relationships?: Array<{ type: string; targetName: string }>;
};

/** Dedupe entities attached to chunks into the graph state's `retrievedEntities` shape. */
function aggregateEntitiesFromChunks(
  chunks: RetrieveResponse['chunks'],
): RetrievedEntityRow[] {
  const out: RetrievedEntityRow[] = [];
  const seen = new Set<string>();
  const push = (name: string, type: string, relationship?: string) => {
    const key = `${name}|||${type}`;
    if (!name.trim() || seen.has(key)) return;
    seen.add(key);
    out.push({
      entityId: key,
      name,
      type: type || 'UNKNOWN',
      relationships: relationship
        ? [{ type: relationship, targetName: '' }]
        : undefined,
    });
  };
  for (const c of chunks) {
    for (const ent of c.entities || []) {
      push(ent.name, ent.type || '', ent.relationship);
    }
    for (const ent of c.relatedEntities || []) {
      push(ent.name, ent.type || '', ent.relationship);
    }
  }
  return out;
}

/**
 * Retrieve node — calls the RAG engine to fetch relevant chunks and entities.
 *
 * The RagClientService is injected via the graph config at compile time.
 */
export function createRetrieveNode(ragClient: RagClientService) {
  return async function retrieveNode(
    state: AuditQueryStateType,
  ): Promise<Partial<AuditQueryStateType>> {
    const startedAt = new Date().toISOString();

    const result = await ragClient.retrieve(
      {
        query: state.query,
        engagementId: state.engagementId,
        mode: state.retrievalMode,
        filters: state.ragFilters ?? {},
        topK: 10,
        includeGlobal: state.includeGlobal,
        appMode: state.mode,
      },
      identityFromState(state),
    );

    const retrievedChunks = result.chunks.map((c) => ({
      chunkId: c.chunkId,
      documentId: c.documentId,
      engagementId: c.engagementId,
      content: c.content,
      score: c.score,
      metadata: c.metadata || {},
      entities: c.entities,
      relatedEntities: c.relatedEntities,
    }));

    const retrievedEntities = aggregateEntitiesFromChunks(result.chunks);

    return {
      retrievedChunks,
      retrievedEntities,
      agentSteps: [
        {
          node: 'retrieve',
          startedAt,
          completedAt: new Date().toISOString(),
          metadata: {
            mode: state.retrievalMode,
            chunksReturned: result.chunks.length,
            entitiesReturned: retrievedEntities.length,
          },
        },
      ],
    };
  };
}
