import { randomUUID } from 'crypto';
import { Injectable, Logger, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HumanMessage } from '@langchain/core/messages';
import { buildAuditQueryGraph } from '../agents/audit-query.graph';
import { getCheckpointer } from '../memory/checkpointer';
import { getMemoryStore } from '../memory/store';
import { applyMessageTrimming } from '../memory/trimming';
import { PolicyService } from '../policy/policy.service';
import { AuthUser } from '../policy/casl-ability.factory';
import { RagClientService } from '../rag-client/rag-client.service';
import { AuditTrailService } from '../audit-trail/audit-trail.service';
import { QueryDto } from './dto/query.dto';
import { RetrievalScopeService } from './retrieval-scope.service';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private compiledGraph: any = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly policyService: PolicyService,
    private readonly ragClient: RagClientService,
    private readonly auditTrailService: AuditTrailService,
    private readonly retrievalScopeService: RetrievalScopeService,
  ) {}

  private async getCompiledGraph() {
    if (this.compiledGraph) {
      return this.compiledGraph;
    }

    const dbUrl = this.configService.get<string>('database.url');
    if (!dbUrl) {
      throw new Error('DATABASE_URL is not configured');
    }

    const checkpointer = await getCheckpointer(dbUrl);
    const store = await getMemoryStore(dbUrl);

    const graph = buildAuditQueryGraph(this.ragClient, this.auditTrailService);
    this.compiledGraph = graph.compile({
      checkpointer,
      store,
    });

    this.logger.log('AuditQueryGraph compiled with checkpointer and store');
    return this.compiledGraph;
  }

  async query(dto: QueryDto, user: AuthUser) {
    // 1. Pre-check engagement access
    await this.policyService.checkEngagementAccess(user, dto.engagementId);

    // 2. Get allowed engagements for policy node
    const { engagementIds } = await this.policyService.getEngagementFilters(
      user.id,
      user.role,
    );

    // 3. Prepare thread_id (for multi-turn conversation)
    const threadId = dto.threadId || randomUUID();
    const runId = randomUUID();

    // 4. Get compiled graph
    const compiledGraph = await this.getCompiledGraph();

    // 5. Invoke the agent graph
    this.logger.log(
      `Invoking AuditQueryGraph: runId=${runId}, threadId=${threadId}`,
    );

    const inputMessages = [new HumanMessage(dto.query)];
    const retrievalScope = await this.retrievalScopeService.resolve(dto);
    const ragFilters =
      this.retrievalScopeService.buildRagFilters(retrievalScope);

    const result = await compiledGraph.invoke(
      {
        messages: inputMessages,
        query: dto.query,
        userId: user.id,
        engagementId: dto.engagementId,
        userRole: user.role,
        allowedEngagementIds: engagementIds,
        mode: dto.mode || 'audit',
        forceDeepAnalysis: dto.forceDeepAnalysis || false,
        includeGlobal: retrievalScope.includeGlobal,
        knowledgeSourceIds: dto.knowledgeSourceIds || [],
        jurisdictions: retrievalScope.jurisdictions || [],
        ragFilters,
        runId,
      },
      {
        configurable: {
          thread_id: threadId,
        },
      },
    );

    // 5b. Apply message trimming to keep conversation manageable
    if (result.messages && result.messages.length > 0) {
      const { trimmed, originalCount, finalCount } = applyMessageTrimming(
        result.messages,
        { maxTurns: 20, maxTokens: 8000 },
      );
      if (trimmed) {
        this.logger.log(
          `Trimmed conversation: ${originalCount} → ${finalCount} messages (thread=${threadId})`,
        );
      }
    }

    // 6. Build response
    return {
      answer: result.answer || '',
      citations: result.citations || [],
      confidence: result.confidence || 0,
      explanation: result.explanation || '',
      abstained: Boolean(result.abstained),
      abstainReason: result.abstainReason || undefined,
      runId,
      threadId,
    };
  }
}
