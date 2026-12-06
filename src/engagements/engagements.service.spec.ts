import { EngagementsService } from './engagements.service';

function setup() {
  const prisma = {
    document: {
      groupBy: jest.fn().mockResolvedValue([
        {
          engagementId: 'e1',
          _count: { _all: 14 },
          _sum: { sizeBytes: 450_000 },
        },
      ]),
    },
    queryLog: {
      groupBy: jest
        .fn()
        .mockResolvedValue([{ engagementId: 'e1', _count: { _all: 9 } }]),
    },
    finding: { groupBy: jest.fn().mockResolvedValue([]) },
    engagement: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'e1', name: 'ITGC Audit FY2025' },
        { id: 'e2', name: 'Empty' },
      ]),
    },
  };
  return { service: new EngagementsService(prisma as any), prisma };
}

describe('EngagementsService stats', () => {
  it('adds document, size, question and finding counts to the list', async () => {
    const { service } = setup();
    const [e1, e2] = (await service.findAll('u1', 'ADMIN')) as any[];
    expect(e1.stats).toEqual({
      documentCount: 14,
      totalSizeBytes: 450_000,
      queryCount: 9,
      findingCount: 0,
    });
    expect(e2.stats.documentCount).toBe(0);
  });

  it('skips the queries when there are no engagements', async () => {
    const { service, prisma } = setup();
    expect(await service.withStats([])).toEqual([]);
    expect(prisma.document.groupBy).not.toHaveBeenCalled();
  });
});
