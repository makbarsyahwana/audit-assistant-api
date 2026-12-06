import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { CorpusScope, DocType, IngestionStatus, Role } from '@prisma/client';
import { DocumentsService, toEngineDocType } from './documents.service';
import { RagClientService } from '../rag-client/rag-client.service';
import { PolicyService } from '../policy/policy.service';

const auditor = { id: 'u1', email: 'a@x', role: Role.AUDITOR };
const admin = { id: 'a1', email: 'admin@x', role: Role.ADMIN };
const file = {
  buffer: Buffer.from('%PDF-1.7'),
  originalname: 'Access Policy.pdf',
  mimetype: 'application/pdf',
  size: 8,
};

function setup({ member = true } = {}) {
  const prisma = {
    document: {
      create: jest
        .fn()
        .mockImplementation(({ data }) => ({ id: 'doc-1', ...data })),
      update: jest
        .fn()
        .mockImplementation(({ data }) => ({ id: 'doc-1', ...data })),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      delete: jest.fn().mockResolvedValue({}),
    },
  } as any;
  const rag = {
    ingestDocument: jest.fn().mockResolvedValue({
      job_id: 'job-1',
      document_id: 'rag-1',
      filename: 'x',
      status: 'pending',
    }),
    ingestionStatus: jest.fn(),
    deleteDocument: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<RagClientService>;
  const policy = {
    checkEngagementAccess: jest.fn().mockImplementation(async () => {
      if (!member) throw new ForbiddenException('no');
    }),
    getEngagementFilters: jest
      .fn()
      .mockResolvedValue({ engagementIds: ['eng-1'] }),
  } as unknown as jest.Mocked<PolicyService>;
  return {
    service: new DocumentsService(prisma, rag, policy),
    prisma,
    rag,
    policy,
  };
}

describe('toEngineDocType', () => {
  it('lowercases known types and maps unknown ones to other', () => {
    expect(toEngineDocType(DocType.POLICY)).toBe('policy');
    expect(toEngineDocType(DocType.CONTRACT)).toBe('contract');
    expect(toEngineDocType(undefined)).toBe('evidence');
  });
});

describe('DocumentsService.upload', () => {
  it('saves the record, forwards the file and stores the engine ids', async () => {
    const { service, prisma, rag } = setup();
    const result = await service.upload(
      file,
      { engagementId: 'eng-1', docType: DocType.POLICY, jurisdiction: 'id' },
      auditor,
    );

    expect(prisma.document.create.mock.calls[0][0].data).toMatchObject({
      engagementId: 'eng-1',
      title: 'Access Policy.pdf',
      ingestionStatus: IngestionStatus.PROCESSING,
      metadata: { jurisdiction: 'ID' },
    });
    const [sentFile, fields, identity] = rag.ingestDocument.mock.calls[0];
    expect(sentFile).toBe(file);
    expect(fields).toMatchObject({
      engagement_id: 'eng-1',
      corpus_scope: 'engagement',
      doc_type: 'policy',
      confidentiality_level: 'internal',
      jurisdiction: 'ID',
    });
    expect(identity).toEqual({
      userId: 'u1',
      role: Role.AUDITOR,
      engagementIds: ['eng-1'],
    });
    expect(result).toMatchObject({ ragDocumentId: 'rag-1', ragJobId: 'job-1' });
  });

  it('marks the record FAILED and reports a gateway error when the engine is down', async () => {
    const { service, prisma, rag } = setup();
    rag.ingestDocument.mockRejectedValueOnce(
      Object.assign(new Error('x'), {
        response: { data: { detail: 'File type not allowed' } },
      }),
    );
    await expect(
      service.upload(file, { engagementId: 'eng-1' }, auditor),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(prisma.document.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          ingestionStatus: IngestionStatus.FAILED,
          ingestionError: 'File type not allowed',
        },
      }),
    );
  });

  it('refuses uploads to engagements the user is not on', async () => {
    const { service, rag } = setup({ member: false });
    await expect(
      service.upload(file, { engagementId: 'eng-2' }, auditor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rag.ingestDocument).not.toHaveBeenCalled();
  });

  it('requires an admin for the shared knowledge base', async () => {
    const { service } = setup();
    await expect(
      service.upload(file, {}, auditor, CorpusScope.GLOBAL),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sends global uploads under __global__', async () => {
    const { service, rag } = setup();
    await service.upload(file, {}, admin, CorpusScope.GLOBAL);
    expect(rag.ingestDocument.mock.calls[0][1]).toMatchObject({
      engagement_id: '__global__',
      corpus_scope: 'global',
    });
  });

  it('rejects an empty file', async () => {
    const { service } = setup();
    await expect(
      service.upload(
        { ...file, buffer: Buffer.alloc(0) },
        { engagementId: 'eng-1' },
        auditor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('DocumentsService status, list and delete', () => {
  const stored = {
    id: 'doc-1',
    engagementId: 'eng-1',
    ragDocumentId: 'rag-1',
    ragJobId: 'job-1',
    ingestionStatus: IngestionStatus.PROCESSING,
    metadata: {},
  };

  it('copies the engine job status onto the document', async () => {
    const { service, prisma, rag } = setup();
    prisma.document.findUnique.mockResolvedValue(stored);
    rag.ingestionStatus.mockResolvedValue({
      job_id: 'job-1',
      status: 'completed',
      chunks_created: 12,
    });
    await service.refreshIngestionStatus('doc-1', auditor);
    expect(prisma.document.update.mock.calls[0][0].data).toMatchObject({
      ingestionStatus: IngestionStatus.COMPLETED,
      ingestionError: null,
      metadata: { chunksCreated: 12 },
    });
  });

  it('keeps an enrichment error on a completed document as a warning', async () => {
    const { service, prisma, rag } = setup();
    prisma.document.findUnique.mockResolvedValue(stored);
    rag.ingestionStatus.mockResolvedValue({
      job_id: 'job-1',
      status: 'completed',
      chunks_created: 12,
      error: 'Indexed and searchable; extract stage failed: RateLimitError',
    });
    await service.refreshIngestionStatus('doc-1', auditor);
    expect(prisma.document.update.mock.calls[0][0].data).toMatchObject({
      ingestionStatus: IngestionStatus.COMPLETED,
      ingestionError:
        'Indexed and searchable; extract stage failed: RateLimitError',
    });
  });

  it('refreshes several documents in one call and skips ones the caller cannot read', async () => {
    const { service, prisma, rag } = setup();
    prisma.document.findUnique.mockImplementation(({ where }: any) =>
      where.id === 'doc-1' ? stored : null,
    );
    rag.ingestionStatus.mockResolvedValue({
      job_id: 'job-1',
      status: 'completed',
      chunks_created: 3,
    });
    const result = await service.refreshIngestionStatuses(
      ['doc-1', 'missing', 'doc-1'],
      auditor,
    );
    expect(result).toHaveLength(1);
    expect(rag.ingestionStatus).toHaveBeenCalledTimes(1);
  });

  it('refreshes documents still indexing before listing them', async () => {
    const { service, prisma, rag } = setup();
    prisma.document.findMany.mockResolvedValue([
      { ...stored, engagement: { id: 'eng-1', name: 'ITGC' } },
      {
        ...stored,
        id: 'doc-2',
        ragJobId: 'job-2',
        ingestionStatus: IngestionStatus.COMPLETED,
      },
    ]);
    prisma.document.findUnique.mockResolvedValue(stored);
    rag.ingestionStatus.mockResolvedValue({
      job_id: 'job-1',
      status: 'completed',
      chunks_created: 4,
    });
    const { data } = await service.findAll({ engagementId: 'eng-1' }, auditor);
    expect(rag.ingestionStatus).toHaveBeenCalledTimes(1);
    expect(data[0]).toMatchObject({
      ingestionStatus: IngestionStatus.COMPLETED,
      engagement: { id: 'eng-1', name: 'ITGC' },
    });
  });

  it("lists only the caller's recent uploads in engagements they can read", async () => {
    const { service, prisma } = setup();
    await service.findMyUploads(auditor);
    const where = prisma.document.findMany.mock.calls[0][0].where;
    expect(where.uploadedById).toBe('u1');
    expect(where.engagementId).toEqual({ in: ['eng-1', '__global__'] });
    expect(where.OR[0].ingestionStatus).toEqual({
      in: [IngestionStatus.PENDING, IngestionStatus.PROCESSING],
    });
  });

  it('limits an unscoped listing to the caller’s engagements plus the shared corpus', async () => {
    const { service, prisma } = setup();
    await service.findAll({}, auditor);
    expect(prisma.document.findMany.mock.calls[0][0].where).toEqual({
      engagementId: { in: ['eng-1', '__global__'] },
    });
  });

  it('removes the indexed copy before the record', async () => {
    const { service, prisma, rag } = setup();
    prisma.document.findUnique.mockResolvedValue(stored);
    await service.remove('doc-1', auditor);
    expect(rag.deleteDocument).toHaveBeenCalledWith('rag-1', expect.anything());
    expect(prisma.document.delete).toHaveBeenCalled();
  });

  it('still deletes the record when the engine no longer has the document', async () => {
    const { service, prisma, rag } = setup();
    prisma.document.findUnique.mockResolvedValue(stored);
    rag.deleteDocument.mockRejectedValueOnce(
      Object.assign(new Error('gone'), { response: { status: 404 } }),
    );
    await service.remove('doc-1', auditor);
    expect(prisma.document.delete).toHaveBeenCalled();
  });

  it('keeps the record when the engine delete fails for another reason', async () => {
    const { service, prisma, rag } = setup();
    prisma.document.findUnique.mockResolvedValue(stored);
    rag.deleteDocument.mockRejectedValueOnce(
      Object.assign(new Error('down'), { response: { status: 503 } }),
    );
    await expect(service.remove('doc-1', auditor)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(prisma.document.delete).not.toHaveBeenCalled();
  });
});
