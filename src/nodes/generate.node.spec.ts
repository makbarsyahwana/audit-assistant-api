import { createGenerateNode } from './generate.node';
import { AuditQueryStateType } from '../state/audit-query.state';
import {
  RagClientService,
  GenerateResponse,
} from '../rag-client/rag-client.service';

function makeState(
  overrides: Partial<AuditQueryStateType> = {},
): AuditQueryStateType {
  return {
    query: 'What does the change management policy require?',
    engagementId: 'eng-1',
    mode: 'audit',
    includeGlobal: true,
    ragFilters: {},
    retrievalMode: 'hybrid',
    retrievedChunks: [
      {
        chunkId: 'c1',
        documentId: 'd1',
        content: 'x',
        score: 0.8,
        metadata: {},
      },
    ],
    agentSteps: [],
    ...overrides,
  } as unknown as AuditQueryStateType;
}

function makeRagClient(result: Partial<GenerateResponse>): RagClientService {
  return {
    generate: jest.fn().mockResolvedValue({
      answer: 'answer',
      citations: [],
      confidence: 0.8,
      model: 'test-model',
      ...result,
    }),
  } as unknown as RagClientService;
}

describe('generateNode abstention', () => {
  it('abstains with no_chunks when nothing was retrieved, without calling the engine', async () => {
    const ragClient = makeRagClient({});
    const node = createGenerateNode(ragClient);

    const result = await node(makeState({ retrievedChunks: [] }));

    expect(ragClient.generate).not.toHaveBeenCalled();
    expect(result.abstained).toBe(true);
    expect(result.abstainReason).toBe('no_chunks');
    expect(result.confidence).toBe(0);
  });

  it('carries the engine abstain reason into state', async () => {
    const node = createGenerateNode(
      makeRagClient({
        answer: 'Saya tidak memiliki bukti yang cukup.',
        confidence: 0,
        abstained: true,
        abstainReason: 'no_citations_low_confidence',
      }),
    );

    const result = await node(makeState());

    expect(result.abstained).toBe(true);
    expect(result.abstainReason).toBe('no_citations_low_confidence');
    expect(result.agentSteps![0].metadata).toMatchObject({
      abstained: true,
      reason: 'no_citations_low_confidence',
    });
  });

  it('defaults to llm_refused when an older engine sends abstained without a reason', async () => {
    const node = createGenerateNode(makeRagClient({ abstained: true }));
    const result = await node(makeState());
    expect(result.abstainReason).toBe('llm_refused');
  });

  it('marks a normal answer as not abstained', async () => {
    const node = createGenerateNode(
      makeRagClient({
        answer: 'Changes need CAB approval [CITE:c1].',
        citations: [{ chunkId: 'c1', documentId: 'd1', excerpt: 'x' }],
        abstained: false,
      }),
    );

    const result = await node(makeState());

    expect(result.abstained).toBe(false);
    expect(result.abstainReason).toBe('');
  });
});
