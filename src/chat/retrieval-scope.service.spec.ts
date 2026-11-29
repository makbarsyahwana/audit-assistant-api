import { CorpusScope } from '@prisma/client';
import { RetrievalScopeService } from './retrieval-scope.service';
import { QueryDto } from './dto/query.dto';

type PrismaStub = {
  engagement: { findUnique: jest.Mock };
  document: { findMany: jest.Mock };
};

function makePrismaStub(
  opts: {
    engagementJurisdiction?: string | null;
    engagementMode?: string;
    documents?: Array<{ id: string; ragDocumentId: string | null }>;
  } = {},
): PrismaStub {
  return {
    engagement: {
      findUnique: jest.fn().mockResolvedValue(
        opts.engagementJurisdiction === undefined
          ? null
          : {
              jurisdiction: opts.engagementJurisdiction,
              mode: opts.engagementMode ?? 'AUDIT',
            },
      ),
    },
    document: {
      findMany: jest.fn().mockResolvedValue(opts.documents ?? []),
    },
  };
}

function makeDto(overrides: Partial<QueryDto> = {}): QueryDto {
  return {
    query: 'q',
    engagementId: 'eng-1',
    ...overrides,
  } as QueryDto;
}

describe('RetrievalScopeService.resolve', () => {
  it('defaults includeGlobal to true and applies no filters in audit mode', async () => {
    const prisma = makePrismaStub({ engagementJurisdiction: 'SG' });
    const svc = new RetrievalScopeService(prisma as any);
    const result = await svc.resolve(makeDto({ mode: 'audit' }));
    expect(result.includeGlobal).toBe(true);
    expect(result.jurisdictions).toBeUndefined();
    expect(result.globalDocumentIds).toBeUndefined();
  });

  it('respects includeGlobal=false from DTO', async () => {
    const prisma = makePrismaStub();
    const svc = new RetrievalScopeService(prisma as any);
    const result = await svc.resolve(makeDto({ includeGlobal: false }));
    expect(result.includeGlobal).toBe(false);
  });

  it('legal mode applies engagement default jurisdiction', async () => {
    const prisma = makePrismaStub({ engagementJurisdiction: 'SG' });
    const svc = new RetrievalScopeService(prisma as any);
    const result = await svc.resolve(makeDto({ mode: 'legal' }));
    expect(result.jurisdictions).toEqual(['SG']);
  });

  it('legal mode default jurisdiction still applies when knowledgeSourceIds are picked', async () => {
    // Regression: previously the `!knowledgeSourceIds?.length` clause silently dropped
    // the engagement default the moment the user added a source, contradicting the
    // UI's "Default jurisdiction for this matter" hint.
    const prisma = makePrismaStub({
      engagementJurisdiction: 'SG',
      documents: [{ id: 'doc-1', ragDocumentId: 'rag-doc-1' }],
    });
    const svc = new RetrievalScopeService(prisma as any);
    const result = await svc.resolve(
      makeDto({ mode: 'legal', knowledgeSourceIds: ['doc-1'] }),
    );
    expect(result.jurisdictions).toEqual(['SG']);
    expect(result.globalDocumentIds).toEqual(['rag-doc-1']);
  });

  it('explicit dto.jurisdictions always wins over engagement default', async () => {
    const prisma = makePrismaStub({ engagementJurisdiction: 'SG' });
    const svc = new RetrievalScopeService(prisma as any);
    const result = await svc.resolve(
      makeDto({ mode: 'legal', jurisdictions: ['us', 'eu'] }),
    );
    expect(result.jurisdictions).toEqual(['US', 'EU']);
  });

  it('audit mode does not apply engagement jurisdiction implicitly', async () => {
    const prisma = makePrismaStub({ engagementJurisdiction: 'SG' });
    const svc = new RetrievalScopeService(prisma as any);
    const result = await svc.resolve(makeDto({ mode: 'audit' }));
    expect(result.jurisdictions).toBeUndefined();
  });

  it('only resolves GLOBAL-scope documents from knowledgeSourceIds', async () => {
    const prisma = makePrismaStub({
      documents: [{ id: 'doc-1', ragDocumentId: null }],
    });
    const svc = new RetrievalScopeService(prisma as any);
    const result = await svc.resolve(
      makeDto({ knowledgeSourceIds: ['doc-1', 'doc-not-found'] }),
    );
    expect(prisma.document.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ corpusScope: CorpusScope.GLOBAL }),
      }),
    );
    expect(result.globalDocumentIds).toEqual(['doc-1']);
  });
});

describe('RetrievalScopeService.buildRagFilters', () => {
  const svc = new RetrievalScopeService(makePrismaStub() as any);

  it('emits empty filters when scope is empty', () => {
    expect(svc.buildRagFilters({ includeGlobal: true })).toEqual({});
  });

  it('maps to snake_case engine-side keys', () => {
    expect(
      svc.buildRagFilters({
        includeGlobal: true,
        globalDocumentIds: ['d1'],
        jurisdictions: ['SG'],
      }),
    ).toEqual({ global_document_ids: ['d1'], jurisdictions: ['SG'] });
  });
});
