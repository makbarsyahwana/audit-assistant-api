import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RagClientService } from '../rag-client/rag-client.service';
import { engineHttpException } from '../rag-client/engine-error';
import { KillSwitchLevel } from './dto/kill-switch.dto';

interface EngineModelCard {
  model_id: string;
  provider: string;
  model_name: string;
  version?: string;
  purpose: string;
  context_window?: number;
  limitations?: string[];
  registered_at?: number;
}

interface EngineDriftAlert {
  metric: string;
  baseline_value: number;
  current_value: number;
  deviation_pct: number;
  threshold_pct: number;
  timestamp: number;
  message?: string;
}

export type ServiceStatus = 'healthy' | 'degraded' | 'down' | 'unknown';

export interface ServiceHealth {
  name: string;
  status: ServiceStatus;
  latencyMs?: number;
  lastChecked: string;
  details?: Record<string, unknown>;
}

const KILL_SWITCH_ACTION = 'governance.kill_switch';

/**
 * Admin views over the RAG engine's governance controls. The UI pages for
 * model cards, the kill switch, drift alerts and system health called API
 * routes that did not exist, and the kill-switch button only changed local
 * state: pressing "Hard stop" did not stop anything.
 */
@Injectable()
export class GovernanceService {
  private readonly logger = new Logger(GovernanceService.name);

  constructor(
    private readonly rag: RagClientService,
    private readonly prisma: PrismaService,
  ) {}

  private async engine<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      throw engineHttpException(err) ?? err;
    }
  }

  async modelCards() {
    const { models } = await this.engine(() =>
      this.rag.opsGet<{ models: EngineModelCard[] }>('/ops/models'),
    );
    return models.map((m) => ({
      id: m.model_id,
      name: m.model_name,
      provider: m.provider,
      version: m.version || 'latest',
      contextWindow: m.context_window ?? 0,
      purpose: m.purpose,
      knownLimitations: m.limitations ?? [],
      lastUpdated: new Date(
        (m.registered_at ?? Date.now() / 1000) * 1000,
      ).toISOString(),
    }));
  }

  async killSwitch() {
    const state = await this.engine(() =>
      this.rag.opsGet<{ level: KillSwitchLevel; reason?: string }>(
        '/health/kill-switch',
      ),
    );
    const last = await this.prisma.auditEvent.findFirst({
      where: { action: KILL_SWITCH_ACTION },
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { email: true } } },
    });
    return {
      level: state.level,
      reason: state.reason || undefined,
      activatedBy: last?.user?.email,
      activatedAt: last?.createdAt.toISOString(),
    };
  }

  async setKillSwitch(level: KillSwitchLevel, reason: string, userId: string) {
    await this.engine(() =>
      this.rag.opsPost('/health/kill-switch', { level, reason }),
    );
    await this.prisma.auditEvent.create({
      data: {
        userId,
        action: KILL_SWITCH_ACTION,
        resourceType: 'KillSwitch',
        details: { level, reason },
      },
    });
    this.logger.warn(`Kill switch set to ${level} by ${userId}: ${reason}`);
    return this.killSwitch();
  }

  async driftAlerts() {
    const { drift_alerts } = await this.engine(() =>
      this.rag.opsGet<{ drift_alerts: EngineDriftAlert[] }>('/ops/drift'),
    );
    return drift_alerts.map((a) => ({
      id: `${a.metric}-${a.timestamp}`,
      agentGraph: 'rag-engine',
      metric: a.metric,
      expected: a.baseline_value,
      actual: a.current_value,
      severity:
        Math.abs(a.deviation_pct) >= 2 * a.threshold_pct
          ? 'critical'
          : 'warning',
      timestamp: new Date(a.timestamp * 1000).toISOString(),
      resolved: false,
    }));
  }

  /** Service checks plus 24-hour query metrics for the admin health page. */
  async systemStatus() {
    const now = new Date().toISOString();
    const services: ServiceHealth[] = [];

    const timed = async (
      name: string,
      probe: () => Promise<Partial<ServiceHealth>>,
    ) => {
      const started = Date.now();
      try {
        const result = await probe();
        services.push({
          name,
          status: 'healthy',
          ...result,
          latencyMs: Date.now() - started,
          lastChecked: now,
        });
      } catch (err) {
        services.push({
          name,
          status: 'down',
          latencyMs: Date.now() - started,
          lastChecked: now,
          details: { error: err instanceof Error ? err.message : String(err) },
        });
      }
    };

    await timed('PostgreSQL', async () => {
      await this.prisma.$queryRaw`SELECT 1`;
      return {};
    });
    await timed('RAG engine', async () => {
      const ready = await this.rag
        .opsGet<{
          status: string;
          checks: Record<string, string>;
        }>('/health/ready')
        .catch((err) => {
          const data = err?.response?.data;
          if (data?.checks) return data;
          throw err;
        });
      return {
        status: ready.status === 'ready' ? 'healthy' : 'degraded',
        details: ready.checks,
      };
    });
    await timed('Ingestion worker', async () => {
      const { queues } = await this.rag.opsGet<{
        queues: Record<
          string,
          { message_count: number; consumer_count: number }
        >;
      }>('/ingest/queue-stats');
      const stages = Object.entries(queues).filter(
        ([name]) => !name.endsWith('dead-letter'),
      );
      const consuming = stages.every(([, q]) => q.consumer_count > 0);
      const deadLetters = queues['ingestion.dead-letter']?.message_count ?? 0;
      return {
        status: !consuming ? 'down' : deadLetters > 0 ? 'degraded' : 'healthy',
        details: {
          queued: stages.reduce((n, [, q]) => n + q.message_count, 0),
          deadLetters,
        },
      };
    });
    await timed('Kill switch', async () => {
      const ks = await this.rag.opsGet<{ level: string; reason?: string }>(
        '/health/kill-switch',
      );
      return {
        status: ks.level === 'active' ? 'healthy' : 'degraded',
        details: { level: ks.level, reason: ks.reason },
      };
    });

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [queries, unanswered, latency, indexed] = await Promise.all([
      this.prisma.queryLog.count({ where: { createdAt: { gte: since } } }),
      this.prisma.queryLog.count({
        where: { createdAt: { gte: since }, abstained: true },
      }),
      this.prisma.queryLog.aggregate({
        _avg: { latencyMs: true },
        where: { createdAt: { gte: since } },
      }),
      this.prisma.document.count({ where: { ingestionStatus: 'COMPLETED' } }),
    ]);
    const metrics = [
      { label: 'Queries (24h)', value: queries, unit: '' },
      {
        label: 'Unanswered (24h)',
        value: queries ? Math.round((unanswered / queries) * 100) : 0,
        unit: '%',
      },
      {
        label: 'Avg latency (24h)',
        value: Math.round(latency._avg.latencyMs ?? 0),
        unit: 'ms',
      },
      { label: 'Documents indexed', value: indexed, unit: '' },
    ];
    return { services, metrics };
  }
}
