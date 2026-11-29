import { UsersService } from './users.service';

type PrismaStub = {
  user: { findMany: jest.Mock };
};

function makePrisma(users: any[]): PrismaStub {
  return {
    user: { findMany: jest.fn().mockResolvedValue(users) },
  };
}

function makeRow(
  overrides: Partial<{ id: string; lastLoginAt: Date | null }> = {},
) {
  return {
    id: 'u-1',
    email: 'a@b.com',
    name: 'A',
    role: 'AUDITOR',
    ssoProvider: null,
    lastLoginAt: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    _count: { engagementMembers: 2 },
    ...overrides,
  };
}

describe('UsersService.findAll status derivation', () => {
  it('returns "inactive" for users who have never logged in', async () => {
    const prisma = makePrisma([makeRow({ lastLoginAt: null })]);
    const svc = new UsersService(prisma as any);
    const result = await svc.findAll();
    expect(result[0].status).toBe('inactive');
  });

  it('returns "active" for recent logins', async () => {
    const recent = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // 7 days ago
    const prisma = makePrisma([makeRow({ lastLoginAt: recent })]);
    const svc = new UsersService(prisma as any);
    const result = await svc.findAll();
    expect(result[0].status).toBe('active');
  });

  it('returns "inactive" when last login is older than the threshold', async () => {
    const stale = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000); // 120 days ago
    const prisma = makePrisma([makeRow({ lastLoginAt: stale })]);
    const svc = new UsersService(prisma as any);
    const result = await svc.findAll();
    expect(result[0].status).toBe('inactive');
  });

  it('includes engagementCount from the relation _count', async () => {
    const prisma = makePrisma([makeRow()]);
    const svc = new UsersService(prisma as any);
    const result = await svc.findAll();
    expect(result[0].engagementCount).toBe(2);
  });
});
