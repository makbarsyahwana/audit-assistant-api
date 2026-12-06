import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Confidentiality,
  CorpusScope,
  DocType,
  IngestionStatus,
  Role,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  IngestFile,
  RagClientService,
  RagIdentity,
} from '../rag-client/rag-client.service';
import { PolicyService } from '../policy/policy.service';
import { AuthUser } from '../policy/casl-ability.factory';
import { GLOBAL_ENGAGEMENT_ID } from '../constants/rag.constants';
import { CreateDocumentDto } from './dto/create-document.dto';
import { UpdateDocumentDto } from './dto/update-document.dto';
import { UploadDocumentDto } from './dto/upload-document.dto';

/** Document types the RAG engine knows; anything else is sent as "other". */
const ENGINE_DOC_TYPES = new Set([
  'policy',
  'framework',
  'evidence',
  'workpaper',
  'report',
  'ticket',
  'standard',
  'regulation',
  'sop',
  'contract',
  'brief',
  'precedent',
  'pleading',
  'obligation',
  'guidance',
  'other',
]);

const ENGINE_STATUS: Record<string, IngestionStatus> = {
  pending: IngestionStatus.PENDING,
  processing: IngestionStatus.PROCESSING,
  completed: IngestionStatus.COMPLETED,
  failed: IngestionStatus.FAILED,
};

const IN_FLIGHT: IngestionStatus[] = [
  IngestionStatus.PENDING,
  IngestionStatus.PROCESSING,
];
/** A finished upload stays in the uploader's list this long. */
const RECENT_UPLOAD_MS = 30 * 60 * 1000;
/** Uploads still indexing after this long are not tracked any more. */
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

/** Uploaded file as provided by multer (FileInterceptor). */
export interface UploadedDocumentFile extends IngestFile {
  size: number;
}

export function toEngineDocType(docType?: DocType | null): string {
  const value = (docType || DocType.EVIDENCE).toLowerCase();
  return ENGINE_DOC_TYPES.has(value) ? value : 'other';
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ragClient: RagClientService,
    private readonly policyService: PolicyService,
  ) {}

  // ---------------------------------------------------------------------------
  // Access
  // ---------------------------------------------------------------------------

  /** Global documents are readable by every signed-in user. */
  private async assertCanRead(engagementId: string, user?: AuthUser) {
    if (!user || engagementId === GLOBAL_ENGAGEMENT_ID) return;
    await this.policyService.checkEngagementAccess(user, engagementId);
  }

  /** Only admins change the global corpus; members change their engagement's documents. */
  private async assertCanWrite(engagementId: string, user?: AuthUser) {
    if (!user) return;
    if (engagementId === GLOBAL_ENGAGEMENT_ID) {
      if (user.role !== Role.ADMIN) {
        throw new ForbiddenException(
          'Only admins can change the shared knowledge base',
        );
      }
      return;
    }
    await this.policyService.checkEngagementAccess(user, engagementId);
  }

  private identity(
    user: AuthUser | undefined,
    engagementId: string,
  ): RagIdentity {
    return {
      userId: user?.id,
      role: user?.role,
      engagementIds: [engagementId],
    };
  }

  // ---------------------------------------------------------------------------
  // Upload + ingestion
  // ---------------------------------------------------------------------------

  /**
   * Store the document record and hand the file to the RAG engine.
   *
   * The record is created first (PROCESSING) so a failed hand-off is visible
   * as FAILED with a reason instead of the upload silently disappearing.
   */
  async upload(
    file: UploadedDocumentFile | undefined,
    dto: UploadDocumentDto,
    user: AuthUser,
    scope: CorpusScope = CorpusScope.ENGAGEMENT,
  ) {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('A non-empty file is required');
    }
    const isGlobal = scope === CorpusScope.GLOBAL;
    const engagementId = isGlobal ? GLOBAL_ENGAGEMENT_ID : dto.engagementId;
    if (!engagementId) {
      throw new BadRequestException('engagementId is required');
    }
    await this.assertCanWrite(engagementId, user);

    const jurisdiction = dto.jurisdiction?.trim().toUpperCase() || undefined;
    const doc = await this.prisma.document.create({
      data: {
        engagementId,
        corpusScope: scope,
        title: dto.title?.trim() || file.originalname,
        docType: dto.docType ?? DocType.EVIDENCE,
        sourceSystem: 'upload',
        mimeType: file.mimetype,
        sizeBytes: file.size ?? file.buffer.length,
        framework: dto.framework,
        clauseId: dto.clauseId,
        controlId: dto.controlId,
        periodStart: dto.periodStart ? new Date(dto.periodStart) : undefined,
        periodEnd: dto.periodEnd ? new Date(dto.periodEnd) : undefined,
        confidentiality: dto.confidentiality ?? Confidentiality.INTERNAL,
        ingestionStatus: IngestionStatus.PROCESSING,
        metadata: jurisdiction ? { jurisdiction } : undefined,
        uploadedById: user.id,
      },
    });

    try {
      const queued = await this.ragClient.ingestDocument(
        file,
        {
          engagement_id: engagementId,
          corpus_scope: isGlobal ? 'global' : 'engagement',
          doc_type: toEngineDocType(doc.docType),
          confidentiality_level: doc.confidentiality.toLowerCase(),
          source_system: 'upload',
          title: doc.title,
          framework: dto.framework,
          clause_id: dto.clauseId,
          control_id: dto.controlId,
          jurisdiction,
        },
        this.identity(user, engagementId),
      );
      return this.prisma.document.update({
        where: { id: doc.id },
        data: {
          ragDocumentId: queued.document_id,
          ragJobId: queued.job_id,
          ingestionStatus: IngestionStatus.PROCESSING,
        },
      });
    } catch (err) {
      const reason = this.engineError(err);
      this.logger.error(`Ingestion hand-off failed for ${doc.id}: ${reason}`);
      await this.prisma.document.update({
        where: { id: doc.id },
        data: {
          ingestionStatus: IngestionStatus.FAILED,
          ingestionError: reason,
        },
      });
      throw new BadGatewayException(
        `The document was saved but could not be sent for indexing: ${reason}`,
      );
    }
  }

  /** Poll the engine job and persist the latest ingestion status. */
  async refreshIngestionStatus(id: string, user?: AuthUser) {
    const doc = await this.findOne(id, user);
    if (!doc.ragJobId) return doc;
    if (
      doc.ingestionStatus === IngestionStatus.COMPLETED ||
      doc.ingestionStatus === IngestionStatus.FAILED
    ) {
      return doc;
    }
    try {
      const job = await this.ragClient.ingestionStatus(
        doc.ragJobId,
        this.identity(user, doc.engagementId),
      );
      const status = ENGINE_STATUS[job.status] ?? doc.ingestionStatus;
      return this.prisma.document.update({
        where: { id },
        data: {
          ingestionStatus: status,
          // A completed job can still carry an error: the chunks are
          // searchable but entity extraction failed. Keep it as a warning.
          ingestionError:
            status === IngestionStatus.FAILED
              ? job.error || 'Indexing failed'
              : (job.error ?? null),
          metadata: {
            ...((doc.metadata as object) ?? {}),
            chunksCreated: job.chunks_created ?? 0,
          } as any,
        },
      });
    } catch (err) {
      this.logger.warn(
        `Status check failed for ${id}: ${this.engineError(err)}`,
      );
      return doc;
    }
  }

  /**
   * Batch form of refreshIngestionStatus. Polling one request per document
   * tripped the 60 req/min throttle as soon as ~5 files were indexing.
   * Documents the caller cannot read are left out rather than failing all.
   */
  async refreshIngestionStatuses(ids: string[], user?: AuthUser) {
    const results = await Promise.allSettled(
      [...new Set(ids)].map((id) => this.refreshIngestionStatus(id, user)),
    );
    return results
      .filter(
        (
          r,
        ): r is PromiseFulfilledResult<
          Awaited<ReturnType<typeof this.refreshIngestionStatus>>
        > => r.status === 'fulfilled',
      )
      .map((r) => r.value);
  }

  /**
   * Refresh documents still indexing before returning them. Statuses were
   * only updated while someone polled, so a file stayed "processing" in
   * every list after its uploader left the page.
   */
  private async withFreshStatus<
    T extends {
      id: string;
      ingestionStatus: IngestionStatus;
      ragJobId: string | null;
    },
  >(docs: T[], user?: AuthUser): Promise<T[]> {
    const stale = docs.filter(
      (d) => d.ragJobId && IN_FLIGHT.includes(d.ingestionStatus),
    );
    if (stale.length === 0) return docs;
    const fresh = await this.refreshIngestionStatuses(
      stale.map((d) => d.id),
      user,
    );
    const byId = new Map(fresh.map((d) => [d.id, d]));
    return docs.map((d) => (byId.has(d.id) ? { ...d, ...byId.get(d.id) } : d));
  }

  /**
   * The caller's own uploads that are still indexing or finished in the last
   * 30 minutes, in any engagement they can read. The UI tracks uploads with
   * this, so leaving the page or reloading does not lose them.
   */
  async findMyUploads(user: AuthUser) {
    const now = Date.now();
    const where: Record<string, unknown> = {
      uploadedById: user.id,
      OR: [
        {
          ingestionStatus: { in: IN_FLIGHT },
          createdAt: { gte: new Date(now - STALE_UPLOAD_MS) },
        },
        { updatedAt: { gte: new Date(now - RECENT_UPLOAD_MS) } },
      ],
    };
    if (user.role !== Role.ADMIN) {
      const { engagementIds } = await this.policyService.getEngagementFilters(
        user.id,
        user.role,
      );
      where.engagementId = { in: [...engagementIds, GLOBAL_ENGAGEMENT_ID] };
    }
    const docs = await this.prisma.document.findMany({
      where,
      include: { engagement: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return this.withFreshStatus(docs, user);
  }

  private engineError(err: unknown): string {
    const anyErr = err as any;
    const detail = anyErr?.response?.data?.detail;
    if (typeof detail === 'string') return detail;
    return anyErr?.message || 'RAG engine unavailable';
  }

  // ---------------------------------------------------------------------------
  // CRUD
  // ---------------------------------------------------------------------------

  /** Register document metadata without a file (connectors, external refs). */
  async create(dto: CreateDocumentDto, user?: AuthUser) {
    const isGlobal = dto.corpusScope === CorpusScope.GLOBAL;
    const engagementId = isGlobal ? GLOBAL_ENGAGEMENT_ID : dto.engagementId;
    if (!engagementId) {
      throw new BadRequestException('engagementId is required');
    }
    await this.assertCanWrite(engagementId, user);
    return this.prisma.document.create({
      data: {
        engagementId,
        corpusScope: dto.corpusScope ?? CorpusScope.ENGAGEMENT,
        title: dto.title,
        docType: dto.docType,
        sourceSystem: dto.sourceSystem,
        sourceUri: dto.sourceUri,
        mimeType: dto.mimeType,
        sizeBytes: dto.sizeBytes,
        framework: dto.framework,
        clauseId: dto.clauseId,
        controlId: dto.controlId,
        entityId: dto.entityId,
        periodStart: dto.periodStart ? new Date(dto.periodStart) : undefined,
        periodEnd: dto.periodEnd ? new Date(dto.periodEnd) : undefined,
        confidentiality: dto.confidentiality,
        metadata: {
          ...(dto.metadata as object),
          ...(dto.jurisdiction
            ? { jurisdiction: dto.jurisdiction.toUpperCase() }
            : {}),
        } as any,
        uploadedById: user?.id,
      },
    });
  }

  async findAll(
    params: {
      engagementId?: string;
      corpusScope?: CorpusScope;
      docType?: string;
      framework?: string;
      search?: string;
      page?: number;
      limit?: number;
    },
    user?: AuthUser,
  ) {
    const {
      engagementId,
      corpusScope,
      docType,
      framework,
      search,
      page = 1,
      limit = 20,
    } = params;
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {};
    if (engagementId) {
      await this.assertCanRead(engagementId, user);
      where.engagementId = engagementId;
    } else if (user && user.role !== Role.ADMIN) {
      // No engagement given: the caller's engagements plus the shared corpus.
      const { engagementIds } = await this.policyService.getEngagementFilters(
        user.id,
        user.role,
      );
      where.engagementId = { in: [...engagementIds, GLOBAL_ENGAGEMENT_ID] };
    }
    if (corpusScope) where.corpusScope = corpusScope;
    if (docType) where.docType = docType.toUpperCase();
    if (framework) where.framework = framework;
    if (search) {
      where.title = { contains: search, mode: 'insensitive' };
    }

    const [data, total] = await Promise.all([
      this.prisma.document.findMany({
        where,
        include: {
          uploadedBy: { select: { id: true, name: true, email: true } },
          engagement: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.document.count({ where }),
    ]);

    return {
      data: await this.withFreshStatus(data, user),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOne(id: string, user?: AuthUser) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: {
        uploadedBy: { select: { id: true, name: true, email: true } },
        engagement: { select: { id: true, name: true } },
      },
    });
    if (!doc) {
      throw new NotFoundException(`Document ${id} not found`);
    }
    await this.assertCanRead(doc.engagementId, user);
    return doc;
  }

  async update(id: string, dto: UpdateDocumentDto, user?: AuthUser) {
    const doc = await this.findOne(id, user);
    await this.assertCanWrite(doc.engagementId, user);
    return this.prisma.document.update({
      where: { id },
      data: {
        ...dto,
        periodStart: dto.periodStart ? new Date(dto.periodStart) : undefined,
        periodEnd: dto.periodEnd ? new Date(dto.periodEnd) : undefined,
        metadata: dto.metadata as any,
      },
    });
  }

  /**
   * Delete the record and the indexed copy. The engine copy goes first: a
   * document that is gone from the list must not keep being cited.
   */
  async remove(id: string, user?: AuthUser) {
    const doc = await this.findOne(id, user);
    await this.assertCanWrite(doc.engagementId, user);
    if (doc.ragDocumentId) {
      try {
        await this.ragClient.deleteDocument(
          doc.ragDocumentId,
          this.identity(user, doc.engagementId),
        );
      } catch (err) {
        const status = (err as any)?.response?.status;
        if (status !== 404) {
          throw new BadGatewayException(
            `Could not remove the indexed copy: ${this.engineError(err)}`,
          );
        }
      }
    }
    await this.prisma.document.delete({ where: { id } });
    return { deleted: true };
  }
}
