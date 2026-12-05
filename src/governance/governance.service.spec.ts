import { HttpStatus } from '@nestjs/common';
import { GovernanceService } from './governance.service';

function setup() {
  const rag = { opsGet: jest.fn(), opsPost: jest.fn().mockResolvedValue({}) };
  const prisma = {
    auditEvent: {
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue({
        user: { email: 'admin@audit.local' },
        createdAt: new Date('2026-12-05T10:00:00Z'),
      }),
    },
    $queryRaw: jest.fn().mockResolvedValue([1]),
    queryLog: {
      count: jest.fn().mockResolvedValueOnce(10).mockResolvedValueOnce(3),
      aggregate: jest.fn().mockResolvedValue({ _avg: { latencyMs: 1234.4 } }),
    },
    document: { count: jest.fn().mockResolvedValue(53) },
  };
  return {
    service: new GovernanceService(rag as any, prisma as any),
    rag,
    prisma,
  };
}

describe('GovernanceService', () => {
  it('sets the engine kill switch and records who did it', async () => {
    const { service, rag, prisma } = setup();
    rag.opsGet.mockResolvedValue({ level: 'hard_stop', reason: 'incident' });
    const state = await service.setKillSwitch(
      'hard_stop',
      'incident',
      'u-admin',
    );
    expect(rag.opsPost).toHaveBeenCalledWith('/health/kill-switch', {
      level: 'hard_stop',
      reason: 'incident',
    });
    expect(prisma.auditEvent.create.mock.calls[0][0].data).toMatchObject({
      userId: 'u-admin',
      action: 'governance.kill_switch',
      details: { level: 'hard_stop', reason: 'incident' },
    });
    expect(state).toMatchObject({
      level: 'hard_stop',
      activatedBy: 'admin@audit.local',
    });
  });

  it('surfaces an unreachable engine as 503, not 500', async () => {
    const { service, rag } = setup();
    rag.opsGet.mockRejectedValue({ isAxiosError: true });
    await expect(service.killSwitch()).rejects.toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
    });
  });

  it('maps engine model cards to the UI shape', async () => {
    const { service, rag } = setup();
    rag.opsGet.mockResolvedValue({
      models: [
        {
          model_id: 'llm-frontier',
          provider: 'openrouter',
          model_name: 'anthropic/claude-sonnet-4-5',
          purpose: 'frontier tier: final answers',
          limitations: ['Audit conclusions require human review'],
          registered_at: 1764900000,
        },
      ],
    });
    const [card] = await service.modelCards();
    expect(card).toMatchObject({
      id: 'llm-frontier',
      name: 'anthropic/claude-sonnet-4-5',
      provider: 'openrouter',
      knownLimitations: ['Audit conclusions require human review'],
    });
  });

  it('reports a worker with no consumers as down and dead letters as degraded', async () => {
    const { service, rag } = setup();
    rag.opsGet.mockImplementation(async (path: string) => {
      if (path === '/health/ready')
        return { status: 'ready', checks: { neo4j: 'up' } };
      if (path === '/ingest/queue-stats')
        return {
          queues: {
            'ingestion.process': { message_count: 2, consumer_count: 1 },
            'ingestion.dead-letter': { message_count: 4, consumer_count: 0 },
          },
        };
      return { level: 'active' };
    });
    const { services, metrics } = await service.systemStatus();
    const worker = services.find((s) => s.name === 'Ingestion worker')!;
    expect(worker.status).toBe('degraded');
    expect(worker.details).toEqual({ queued: 2, deadLetters: 4 });
    expect(metrics).toContainEqual({
      label: 'Unanswered (24h)',
      value: 30,
      unit: '%',
    });
  });
});
