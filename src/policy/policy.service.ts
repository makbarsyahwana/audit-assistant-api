import { Injectable, ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  AuthUser,
  AppAbility,
  createAbilityForUser,
} from './casl-ability.factory';

@Injectable()
export class PolicyService {
  constructor(private readonly prisma: PrismaService) {}

  createAbility(user: AuthUser): AppAbility {
    return createAbilityForUser(user);
  }

  async getUserEngagementIds(userId: string): Promise<string[]> {
    const memberships = await this.prisma.engagementMember.findMany({
      where: { userId },
      select: { engagementId: true },
    });
    return memberships.map((m) => m.engagementId);
  }

  async checkEngagementAccess(user: AuthUser, engagementId: string): Promise<void> {
    // Trust the JWT-derived role: it was signed by the auth issuer and validated by
    // JwtAuthGuard before any controller runs. Re-fetching the user from Postgres
    // on every chat query is hot-path latency for no security gain.
    if (user.role === Role.ADMIN) {
      return;
    }

    const membership = await this.prisma.engagementMember.findUnique({
      where: {
        userId_engagementId: { userId: user.id, engagementId },
      },
    });

    if (!membership) {
      throw new ForbiddenException(
        'You do not have access to this engagement',
      );
    }

    const ability = createAbilityForUser(user);
    if (!ability.can('query', 'Engagement')) {
      throw new ForbiddenException(
        'You do not have permission to run RAG queries against this engagement.',
      );
    }
  }

  async getEngagementFilters(
    userId: string,
    userRole: Role,
  ): Promise<{ engagementIds: string[] }> {
    if (userRole === Role.ADMIN) {
      const allEngagements = await this.prisma.engagement.findMany({
        select: { id: true },
      });
      return { engagementIds: allEngagements.map((e) => e.id) };
    }

    const engagementIds = await this.getUserEngagementIds(userId);
    return { engagementIds };
  }
}
