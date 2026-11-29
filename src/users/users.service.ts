import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

/** Users who haven't logged in within this window are reported as `inactive`. */
const INACTIVE_DAYS = 90;

type UserStatus = 'active' | 'inactive';

function deriveStatus(lastLoginAt: Date | null | undefined): UserStatus {
  if (!lastLoginAt) {
    return 'inactive';
  }
  const ageMs = Date.now() - lastLoginAt.getTime();
  const inactiveThresholdMs = INACTIVE_DAYS * 24 * 60 * 60 * 1000;
  return ageMs > inactiveThresholdMs ? 'inactive' : 'active';
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateUserDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        name: dto.name,
        role: dto.role,
        passwordHash,
      },
    });

    return this.sanitize(user);
  }

  async findAll() {
    const users = await this.prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        ssoProvider: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { engagementMembers: true } },
      },
    });
    return users.map(({ _count, lastLoginAt, ...user }) => ({
      ...user,
      lastLoginAt: lastLoginAt ?? undefined,
      engagementCount: _count.engagementMembers,
      status: deriveStatus(lastLoginAt),
    }));
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!user) {
      throw new NotFoundException(`User ${id} not found`);
    }
    return user;
  }

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email } });
  }

  async update(id: string, dto: UpdateUserDto) {
    await this.findOne(id);
    const user = await this.prisma.user.update({
      where: { id },
      data: dto,
    });
    return this.sanitize(user);
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.prisma.user.delete({ where: { id } });
    return { deleted: true };
  }

  private sanitize(user: any) {
    const { passwordHash: _passwordHash, ...rest } = user;
    return rest;
  }
}
