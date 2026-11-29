import { Logger } from '@nestjs/common';
import { createLogAuditTrailNode } from './log-audit-trail.node';
import { AuditQueryStateType } from '../state/audit-query.state';
import { AuditTrailService } from '../audit-trail/audit-trail.service';
import { GLOBAL_ENGAGEMENT_ID } from '../constants/rag.constants';

function makeAuditTrailMock(): jest.Mocked<AuditTrailService> {
  return {
    logQuery: jest.fn().mockResolvedValue({ id: 'queryLog-1' }),
    logRetrievalEvents: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<AuditTrailService>;
}

function makeState(
  overrides: Partial<AuditQueryStateType> = {},
): AuditQueryStateType {
  return {
    messages: [],
    query: 'q',
    userId: 'user-1',
    engagementId: 'eng-1',
    userRole: 'AUDITOR',
    accessAllowed: true,
    allowedEngagementIds: ['eng-1'],
    mode: 'audit',
    forceDeepAnalysis: false,
    includeGlobal: true,
    knowledgeSourceIds: [],
    jurisdictions: [],
    ragFilters: {},
    retrievalMode: 'hybrid',
    retrievedChunks: [],
    retrievedEntities: [],
    answer: '',
    citations: [],
    confidence: 0,
    explanation: '',
    abstained: false,
    abstainReason: '',
    runId: 'run-1',
    agentSteps: [],
    error: '',
    guardrailPassed: true,
    guardrailMessage: '',
    complexity: 'simple',
    rlmIterations: 0,
    rlmSubCalls: 0,
    rlmTrace: [],
    planningSteps: [],
    toolResults: [],
    criticEvaluations: [],
    agenticIterations: 0,
    ...overrides,
  } as AuditQueryStateType;
}

describe('logAuditTrailNode global-corpus log line', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it('emits a parseable JSON event when global chunks appear in retrieval', async () => {
    const node = createLogAuditTrailNode(makeAuditTrailMock());
    await node(
      makeState({
        retrievedChunks: [
          {
            chunkId: 'c1',
            documentId: 'd1',
            engagementId: GLOBAL_ENGAGEMENT_ID,
            content: '',
            score: 0.5,
            metadata: {},
          },
          {
            chunkId: 'c2',
            documentId: 'd2',
            engagementId: 'eng-1',
            content: '',
            score: 0.4,
            metadata: {},
          },
        ] as any,
        jurisdictions: ['SG'],
      }),
    );

    const auditLine = logSpy.mock.calls
      .map((args) => args[0])
      .find(
        (s: unknown) =>
          typeof s === 'string' && s.includes('audit.query.global_corpus'),
      );
    expect(auditLine).toBeDefined();

    const payload = JSON.parse(auditLine as string);
    expect(payload).toMatchObject({
      event: 'audit.query.global_corpus',
      userId: 'user-1',
      engagementId: 'eng-1',
      runId: 'run-1',
      globalChunksInRetrieval: 1,
      globalChunksInCitations: 0,
      jurisdictions: ['SG'],
    });
  });

  it('emits when global chunks appear only in citations', async () => {
    const node = createLogAuditTrailNode(makeAuditTrailMock());
    await node(
      makeState({
        citations: [
          {
            chunkId: 'c1',
            engagementId: GLOBAL_ENGAGEMENT_ID,
            documentId: 'd1',
            documentName: '',
            excerpt: '',
            score: 0.9,
            retrievalType: 'hybrid',
          },
        ] as any,
      }),
    );
    const auditLine = logSpy.mock.calls
      .map((args) => args[0])
      .find(
        (s: unknown) =>
          typeof s === 'string' && s.includes('audit.query.global_corpus'),
      );
    expect(auditLine).toBeDefined();
    const payload = JSON.parse(auditLine as string);
    expect(payload.globalChunksInCitations).toBe(1);
  });

  it('does not emit when no global chunks are touched', async () => {
    const node = createLogAuditTrailNode(makeAuditTrailMock());
    await node(
      makeState({
        retrievedChunks: [
          {
            chunkId: 'c1',
            documentId: 'd1',
            engagementId: 'eng-1',
            content: '',
            score: 0.5,
            metadata: {},
          },
        ] as any,
      }),
    );
    const found = logSpy.mock.calls
      .map((args) => args[0])
      .some(
        (s: unknown) =>
          typeof s === 'string' && s.includes('audit.query.global_corpus'),
      );
    expect(found).toBe(false);
  });
});

describe('logAuditTrailNode unanswered questions', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  const noEvidenceLine = () =>
    logSpy.mock.calls
      .map((args) => args[0])
      .find(
        (s: unknown) =>
          typeof s === 'string' && s.includes('audit.query.no_evidence'),
      );

  it('persists abstained + reason on the QueryLog and emits a no_evidence event', async () => {
    const trail = makeAuditTrailMock();
    const node = createLogAuditTrailNode(trail);
    await node(
      makeState({
        abstained: true,
        abstainReason: 'no_chunks',
        mode: 'legal',
        jurisdictions: ['ID'],
      }),
    );

    expect(trail.logQuery).toHaveBeenCalledWith(
      expect.objectContaining({ abstained: true, abstainReason: 'no_chunks' }),
    );
    const payload = JSON.parse(noEvidenceLine() as string);
    expect(payload).toMatchObject({
      event: 'audit.query.no_evidence',
      engagementId: 'eng-1',
      mode: 'legal',
      reason: 'no_chunks',
      chunksRetrieved: 0,
      jurisdictions: ['ID'],
    });
  });

  it('records answered questions as not abstained and stays quiet', async () => {
    const trail = makeAuditTrailMock();
    const node = createLogAuditTrailNode(trail);
    await node(makeState({ answer: 'Control CHG-01 ...', confidence: 0.8 }));

    expect(trail.logQuery).toHaveBeenCalledWith(
      expect.objectContaining({ abstained: false, abstainReason: undefined }),
    );
    expect(noEvidenceLine()).toBeUndefined();
  });
});
