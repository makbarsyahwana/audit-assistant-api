import { Injectable } from '@nestjs/common';
import { CorpusScope } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QueryDto } from './dto/query.dto';

export interface ResolvedRetrievalScope {
  includeGlobal: boolean;
  globalDocumentIds?: string[];
  jurisdictions?: string[];
}

@Injectable()
export class RetrievalScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(dto: QueryDto): Promise<ResolvedRetrievalScope> {
    const mode = dto.mode || 'audit';
    const includeGlobal = dto.includeGlobal !== false;

    const engagement = await this.prisma.engagement.findUnique({
      where: { id: dto.engagementId },
      select: { jurisdiction: true, mode: true },
    });

    let globalDocumentIds: string[] | undefined;
    if (dto.knowledgeSourceIds?.length) {
      const docs = await this.prisma.document.findMany({
        where: {
          id: { in: dto.knowledgeSourceIds },
          corpusScope: CorpusScope.GLOBAL,
        },
        select: { id: true, ragDocumentId: true },
      });
      globalDocumentIds = docs.map((d) => d.ragDocumentId || d.id);
    }

    // Resolution order:
    //   1. Explicit `dto.jurisdictions` always wins.
    //   2. Legal mode falls back to the engagement's default jurisdiction. This applies
    //      regardless of whether knowledge-source IDs are picked — the source IDs are
    //      already pre-filtered to GLOBAL docs by the prior `findMany`, so layering
    //      jurisdiction on top is safe and matches the UI's "Default jurisdiction" hint.
    let jurisdictions: string[] | undefined;
    if (dto.jurisdictions?.length) {
      jurisdictions = dto.jurisdictions.map((j) => j.toUpperCase());
    } else if (mode === 'legal' && engagement?.jurisdiction) {
      jurisdictions = [engagement.jurisdiction.toUpperCase()];
    }

    return {
      includeGlobal,
      globalDocumentIds,
      jurisdictions,
    };
  }

  buildRagFilters(scope: ResolvedRetrievalScope): Record<string, unknown> {
    const filters: Record<string, unknown> = {};
    if (scope.globalDocumentIds?.length) {
      filters.global_document_ids = scope.globalDocumentIds;
    }
    if (scope.jurisdictions?.length) {
      filters.jurisdictions = scope.jurisdictions;
    }
    return filters;
  }
}
