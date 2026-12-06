import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEngagementDto } from './dto/create-engagement.dto';
import { UpdateEngagementDto } from './dto/update-engagement.dto';
import { AddMemberDto } from './dto/add-member.dto';

export interface EngagementStats {
  documentCount: number;
  totalSizeBytes: number;
  queryCount: number;
  findingCount: number;
}

@Injectable()
export class EngagementsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateEngagementDto) {
    return this.prisma.engagement.create({
      data: {
        name: dto.name,
        entityId: dto.entityId,
        status: dto.status,
        mode: dto.mode,
      },
      include: { members: true },
    });
  }

  async findAll(userId?: string, userRole?: string, mode?: string) {
    const modeFilter = mode ? { mode: mode as any } : {};

    // Admins see all engagements
    if (userRole === 'ADMIN') {
      return this.withStats(
        await this.prisma.engagement.findMany({
          where: { ...modeFilter },
          include: {
            members: {
              include: {
                user: { select: { id: true, name: true, email: true } },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        }),
      );
    }

    // Others see only engagements they belong to
    return this.withStats(
      await this.prisma.engagement.findMany({
        where: {
          members: { some: { userId } },
          ...modeFilter,
        },
        include: {
          members: {
            include: {
              user: { select: { id: true, name: true, email: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  /**
   * Document, question and finding counts per engagement. The UI read
   * engagement.stats, which the API never sent, so the Repository and
   * engagement pages showed 0 documents everywhere.
   */
  async withStats<T extends { id: string }>(
    engagements: T[],
  ): Promise<(T & { stats: EngagementStats })[]> {
    const ids = engagements.map((e) => e.id);
    if (ids.length === 0) return [];
    const where = { engagementId: { in: ids } };
    const [docs, queries, findings] = await Promise.all([
      this.prisma.document.groupBy({
        by: ['engagementId'],
        where,
        _count: { _all: true },
        _sum: { sizeBytes: true },
      }),
      this.prisma.queryLog.groupBy({
        by: ['engagementId'],
        where,
        _count: { _all: true },
      }),
      this.prisma.finding.groupBy({
        by: ['engagementId'],
        where,
        _count: { _all: true },
      }),
    ]);
    const count = (
      rows: { engagementId: string; _count: { _all: number } }[],
    ) => new Map(rows.map((r) => [r.engagementId, r._count._all]));
    const docCount = count(docs);
    const docSize = new Map(
      docs.map((d) => [d.engagementId, d._sum.sizeBytes ?? 0]),
    );
    const queryCount = count(queries);
    const findingCount = count(findings);
    return engagements.map((e) => ({
      ...e,
      stats: {
        documentCount: docCount.get(e.id) ?? 0,
        totalSizeBytes: docSize.get(e.id) ?? 0,
        queryCount: queryCount.get(e.id) ?? 0,
        findingCount: findingCount.get(e.id) ?? 0,
      },
    }));
  }

  async findOne(id: string) {
    const engagement = await this.prisma.engagement.findUnique({
      where: { id },
      include: {
        members: {
          include: {
            user: { select: { id: true, name: true, email: true, role: true } },
          },
        },
      },
    });
    if (!engagement) {
      throw new NotFoundException(`Engagement ${id} not found`);
    }
    const [withStats] = await this.withStats([engagement]);
    return withStats;
  }

  async update(id: string, dto: UpdateEngagementDto) {
    await this.findOne(id);
    return this.prisma.engagement.update({
      where: { id },
      data: dto,
      include: { members: true },
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.prisma.engagement.delete({ where: { id } });
    return { deleted: true };
  }

  async addMember(engagementId: string, dto: AddMemberDto) {
    await this.findOne(engagementId);

    const existing = await this.prisma.engagementMember.findUnique({
      where: {
        userId_engagementId: {
          userId: dto.userId,
          engagementId,
        },
      },
    });
    if (existing) {
      throw new ConflictException(
        'User is already a member of this engagement',
      );
    }

    return this.prisma.engagementMember.create({
      data: {
        userId: dto.userId,
        engagementId,
        role: dto.role,
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });
  }

  async removeMember(engagementId: string, userId: string) {
    const membership = await this.prisma.engagementMember.findUnique({
      where: {
        userId_engagementId: { userId, engagementId },
      },
    });
    if (!membership) {
      throw new NotFoundException('Membership not found');
    }

    await this.prisma.engagementMember.delete({
      where: { id: membership.id },
    });
    return { deleted: true };
  }
}
