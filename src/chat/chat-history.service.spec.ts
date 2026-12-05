import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ChatHistoryService } from './chat-history.service';

const user = { id: 'u1', email: 'a@x', role: Role.AUDITOR };
const at = (m: number) => new Date(Date.UTC(2026, 11, 5, 10, m));

function setup(rows: any[], member = true) {
  const prisma = { queryLog: { findMany: jest.fn().mockResolvedValue(rows) } };
  const policy = {
    checkEngagementAccess: jest.fn().mockImplementation(async () => {
      if (!member) throw new ForbiddenException();
    }),
  };
  return {
    service: new ChatHistoryService(prisma as any, policy as any),
    prisma,
  };
}

describe('ChatHistoryService', () => {
  it('lists conversations newest first, titled by their first question', async () => {
    const { service, prisma } = setup([
      { threadId: 't2', queryText: 'Who owns CHG-01?', createdAt: at(30) },
      { threadId: 't1', queryText: 'And who approves it?', createdAt: at(20) },
      {
        threadId: 't1',
        queryText: 'What does CHG-01 require?',
        createdAt: at(10),
      },
    ]);
    const threads = await service.listThreads(user, 'eng-1');
    expect(threads.map((t) => [t.threadId, t.title, t.questions])).toEqual([
      ['t2', 'Who owns CHG-01?', 1],
      ['t1', 'What does CHG-01 require?', 2],
    ]);
    expect(prisma.queryLog.findMany.mock.calls[0][0].where).toEqual({
      userId: 'u1',
      engagementId: 'eng-1',
      threadId: { not: null },
    });
  });

  it('rebuilds a conversation as question/answer pairs with citations', async () => {
    const { service, prisma } = setup([
      {
        queryText: 'Q1',
        responseText: 'A1 [CITE:c1]',
        citations: [{ chunkId: 'c1' }],
        confidence: 0.9,
        abstained: false,
        createdAt: at(1),
        runId: 'r1',
      },
      {
        queryText: 'Q2',
        responseText: '',
        explanation: 'The AI service could not answer right now.',
        abstained: true,
        abstainReason: 'service_unavailable',
        createdAt: at(2),
      },
    ]);
    const messages = await service.getThread(user, 'eng-1', 't1');
    expect(messages.map((m) => [m.role, m.content])).toEqual([
      ['user', 'Q1'],
      ['assistant', 'A1 [CITE:c1]'],
      ['user', 'Q2'],
      ['assistant', 'The AI service could not answer right now.'],
    ]);
    expect(messages[1].citations).toEqual([{ chunkId: 'c1' }]);
    // only the caller's own conversation
    expect(prisma.queryLog.findMany.mock.calls[0][0].where.userId).toBe('u1');
  });

  it('hides conversations the user does not own', async () => {
    const { service } = setup([]);
    await expect(
      service.getThread(user, 'eng-1', 'other'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses engagements the user is not a member of', async () => {
    const { service } = setup([], false);
    await expect(service.listThreads(user, 'eng-2')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
