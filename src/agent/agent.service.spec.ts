import { ForbiddenException, HttpStatus } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AgentService, parseSseEvents } from './agent.service';

const owner = { id: 'u1', email: 'Admin@Audit.local', role: Role.ADMIN };
const other = { id: 'u2', email: 'auditor@audit.local', role: Role.AUDITOR };

function sseBody(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

function setup({
  ownerEmails = ['admin@audit.local'],
  authMode = 'subscription',
  upstream = undefined as unknown,
} = {}) {
  const rag = {
    opsGet: jest
      .fn()
      .mockResolvedValue({ enabled: true, authMode, model: 'claude-opus-5-5' }),
    openAgentStream: jest.fn().mockResolvedValue(upstream),
  };
  const policy = {
    checkEngagementAccess: jest.fn().mockResolvedValue(undefined),
    getEngagementFilters: jest
      .fn()
      .mockResolvedValue({ engagementIds: ['eng-1'] }),
  };
  const auditTrail = { logQuery: jest.fn().mockResolvedValue({}) };
  const config = { get: jest.fn().mockReturnValue(ownerEmails) };
  const service = new AgentService(
    rag as any,
    policy as any,
    auditTrail as any,
    config as any,
  );
  const res = {
    status: jest.fn(),
    setHeader: jest.fn(),
    flushHeaders: jest.fn(),
    write: jest.fn(),
    end: jest.fn(),
  };
  return { service, rag, policy, auditTrail, res };
}

describe('parseSseEvents', () => {
  it('returns complete events and keeps a partial one for the next chunk', () => {
    const { events, rest } = parseSseEvents(
      'data: {"type":"text","delta":"Hi"}\n\ndata: {"type":"do',
    );
    expect(events).toEqual([{ type: 'text', delta: 'Hi' }]);
    expect(rest).toBe('data: {"type":"do');
  });
});

describe('AgentService.status', () => {
  it('limits the Claude Code sign-in to the configured owner', async () => {
    const { service } = setup();
    expect((await service.status(owner)).enabled).toBe(true);
    const refused = await service.status(other);
    expect(refused.enabled).toBe(false);
    expect(refused.reason).toMatch(/owner/);
  });

  it('refuses everyone in subscription mode until an owner is configured', async () => {
    const { service } = setup({ ownerEmails: [] });
    expect((await service.status(owner)).reason).toMatch(/AGENT_OWNER_EMAILS/);
  });

  it('opens the agent to engagement members with an API key', async () => {
    const { service } = setup({ authMode: 'api_key' });
    expect((await service.status(other)).enabled).toBe(true);
  });
});

describe('AgentService.stream', () => {
  const dto = { question: 'What is the cap?', engagementId: 'eng-1' };

  it('refuses a non-owner before contacting the engine', async () => {
    const { service, rag, res } = setup();
    await expect(
      service.stream(dto, other, res as any, () => undefined),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rag.openAgentStream).not.toHaveBeenCalled();
  });

  it('relays the stream and logs the answered question', async () => {
    const upstream = {
      ok: true,
      body: sseBody([
        'data: {"type":"start","sessionId":"s1"}\n\n',
        'data: {"type":"done","answer":"USD 2m [S1]","sessionId":"s1","turns":3,',
        '"citations":[{"ref":"S1"}],"searches":[{"query":"cap"}]}\n\n',
      ]),
    };
    const { service, rag, policy, auditTrail, res } = setup({ upstream });
    await service.stream(dto, owner, res as any, () => undefined);

    expect(policy.checkEngagementAccess).toHaveBeenCalledWith(owner, 'eng-1');
    expect(rag.openAgentStream.mock.calls[0][0]).toMatchObject({
      engagement_id: 'eng-1',
      include_global: true,
    });
    expect(rag.openAgentStream.mock.calls[0][1]).toEqual({
      userId: 'u1',
      role: Role.ADMIN,
      engagementIds: ['eng-1'],
    });
    expect(res.write).toHaveBeenCalledTimes(3);
    expect(res.end).toHaveBeenCalled();
    expect(auditTrail.logQuery.mock.calls[0][0]).toMatchObject({
      queryText: 'What is the cap?',
      responseText: 'USD 2m [S1]',
      retrievalMode: 'agent',
      runId: 's1',
      abstained: false,
    });
  });

  it('logs an engine error as unanswered', async () => {
    const upstream = {
      ok: true,
      body: sseBody(['data: {"type":"error","message":"Not signed in"}\n\n']),
    };
    const { service, auditTrail, res } = setup({ upstream });
    await service.stream(dto, owner, res as any, () => undefined);
    expect(auditTrail.logQuery.mock.calls[0][0]).toMatchObject({
      abstained: true,
      abstainReason: 'service_unavailable',
      explanation: 'Not signed in',
    });
  });

  it('turns an engine refusal into the matching HTTP error', async () => {
    const upstream = {
      ok: false,
      status: 503,
      json: async () => ({ detail: 'kill switch: hard_stop' }),
    };
    const { service, res } = setup({ upstream });
    await expect(
      service.stream(dto, owner, res as any, () => undefined),
    ).rejects.toMatchObject({ status: HttpStatus.SERVICE_UNAVAILABLE });
    expect(res.flushHeaders).not.toHaveBeenCalled();
  });
});

describe('AgentService.chatOwnerOnlyReason', () => {
  it('limits chat to the owner while the chat tiers run on the sign-in', async () => {
    const { service, rag } = setup();
    rag.opsGet.mockResolvedValue({ enabled: true, chatOnClaudeSignin: true });
    expect(await service.chatOwnerOnlyReason(owner)).toBeUndefined();
    expect(await service.chatOwnerOnlyReason(other)).toMatch(/owner/);
  });

  it('leaves chat open when the tiers use an API provider', async () => {
    const { service, rag } = setup();
    rag.opsGet.mockResolvedValue({ enabled: true, chatOnClaudeSignin: false });
    expect(await service.chatOwnerOnlyReason(other)).toBeUndefined();
  });
});
