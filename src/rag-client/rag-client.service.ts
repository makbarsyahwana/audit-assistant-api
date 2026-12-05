import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

import { normalizeRagRetrievalMode } from './retrieve-mode';

export interface RetrieveRequest {
  query: string;
  engagementId: string;
  /** Retrieval mode or router alias; normalized to RAG engine enum before call. */
  mode?: string;
  filters?: Record<string, unknown>;
  topK?: number;
  appMode?: string;
  /** When false, RAG engine scopes retrieval to the engagement only (no global corpus). */
  includeGlobal?: boolean;
}

export interface RetrieveResponse {
  chunks: Array<{
    chunkId: string;
    documentId: string;
    engagementId?: string;
    content: string;
    score: number;
    metadata: Record<string, unknown>;
    entities?: Array<{ name: string; type: string; relationship?: string }>;
    relatedEntities?: Array<{
      name: string;
      type: string;
      relationship?: string;
    }>;
  }>;
  entities?: Array<{
    entityId: string;
    name: string;
    type: string;
    relationships?: Array<{
      type: string;
      targetName: string;
    }>;
  }>;
}

export interface GenerateRequest {
  query: string;
  engagementId: string;
  mode?: string;
  topK?: number;
  filters?: Record<string, unknown>;
  appMode?: string;
  includeGlobal?: boolean;
}

// ---------------------------------------------------------------------------
// RLM Execute types
// ---------------------------------------------------------------------------

export interface RlmExecuteRequest {
  query: string;
  engagementId: string;
  context?: string;
  maxIterations?: number;
  maxDepth?: number;
  maxSubCalls?: number;
  appMode?: string;
}

export interface RlmIteration {
  iteration: number;
  code: string;
  stdout: string;
  stateChanges: Record<string, string>;
  modelUsed?: string;
  tokensUsed?: number;
  durationMs?: number;
  error?: string;
}

export interface RlmExecuteResponse {
  status: 'completed' | 'max_iterations' | 'error' | 'killed' | 'timeout';
  answer: string;
  iterationsUsed: number;
  subCallsUsed: number;
  totalTokens: number;
  maxDepthReached: number;
  durationMs?: number;
  error?: string;
}

export interface GenerateResponse {
  answer: string;
  citations: Array<{
    chunkId: string;
    documentId: string;
    engagementId?: string;
    documentName?: string;
    sourceUrl?: string | null;
    pageNumber?: number;
    excerpt: string;
    score?: number;
  }>;
  confidence: number;
  explanation?: string;
  retrievalMode?: string;
  chunksRetrieved?: number;
  latencyMs?: number;
  abstained?: boolean;
  /** no_chunks | llm_refused | no_citations_low_confidence | guardrail_blocked | circuit_open */
  abstainReason?: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
}

/**
 * Who is calling the RAG engine on whose behalf. Sent as X-User-Id,
 * X-User-Role and X-Engagement-Ids; the engine rejects requests for an
 * engagement that is not in the list (defence in depth behind the API's
 * own policy check).
 */
export interface RagIdentity {
  userId?: string;
  role?: string;
  engagementIds?: string[];
}

/** Identity for a graph node: the user and the one engagement being queried. */
export function identityFromState(state: {
  userId?: string;
  userRole?: string;
  engagementId?: string;
}): RagIdentity {
  return {
    userId: state.userId,
    role: state.userRole,
    engagementIds: state.engagementId ? [state.engagementId] : [],
  };
}

export interface IngestFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
}

/** Form fields accepted by the engine's POST /ingest/document. */
export interface IngestFields {
  engagement_id: string;
  doc_type?: string;
  corpus_scope?: 'engagement' | 'global';
  confidentiality_level?: string;
  source_system?: string;
  title?: string;
  tags?: string;
  framework?: string;
  clause_id?: string;
  control_id?: string;
  jurisdiction?: string;
}

/** Engine ingest responses are snake_case (plain pydantic models). */
export interface IngestResponse {
  job_id: string;
  document_id: string;
  filename: string;
  status: string;
  message?: string;
}

export interface IngestStatusResponse {
  job_id: string;
  document_id?: string | null;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  chunks_created?: number;
  entities_extracted?: number;
  error?: string | null;
}

@Injectable()
export class RagClientService {
  private readonly logger = new Logger(RagClientService.name);
  private readonly baseUrl: string;
  private readonly serviceToken: string;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {
    this.baseUrl = this.configService.get<string>(
      'ragEngine.url',
      'http://localhost:8001',
    );
    this.serviceToken = this.configService.get<string>(
      'ragEngine.serviceToken',
      '',
    );
  }

  /** Service auth + identity headers for one engine call. */
  requestConfig(identity?: RagIdentity): { headers: Record<string, string> } {
    const headers: Record<string, string> = {};
    if (this.serviceToken) {
      headers.Authorization = `Bearer ${this.serviceToken}`;
    }
    if (identity?.userId) headers['X-User-Id'] = identity.userId;
    if (identity?.role) headers['X-User-Role'] = identity.role;
    if (identity?.engagementIds?.length) {
      headers['X-Engagement-Ids'] = identity.engagementIds.join(',');
    }
    return { headers };
  }

  async retrieve(
    request: RetrieveRequest,
    identity?: RagIdentity,
  ): Promise<RetrieveResponse> {
    const mode = normalizeRagRetrievalMode(request.mode);
    this.logger.debug(
      `Retrieving for query: "${request.query}" mode=${mode} (raw=${request.mode || 'hybrid'})`,
    );

    const { data } = await firstValueFrom(
      this.httpService.post<RetrieveResponse>(
        `${this.baseUrl}/retrieve/`,
        {
          query: request.query,
          engagement_id: request.engagementId,
          mode,
          filters: request.filters ?? {},
          top_k: request.topK || 10,
          app_mode: request.appMode || 'audit',
          include_global: request.includeGlobal !== false,
        },
        this.requestConfig(identity),
      ),
    );

    this.logger.debug(`Retrieved ${data.chunks.length} chunks`);
    return data;
  }

  async generate(
    request: GenerateRequest,
    identity?: RagIdentity,
  ): Promise<GenerateResponse> {
    this.logger.debug(`Generating answer for query: "${request.query}"`);

    const mode = normalizeRagRetrievalMode(request.mode);
    const { data } = await firstValueFrom(
      this.httpService.post<GenerateResponse>(
        `${this.baseUrl}/generate/`,
        {
          query: request.query,
          engagement_id: request.engagementId,
          mode,
          top_k: request.topK ?? 10,
          filters: request.filters,
          app_mode: request.appMode || 'audit',
          include_global: request.includeGlobal !== false,
        },
        this.requestConfig(identity),
      ),
    );

    this.logger.debug(`Generated answer with confidence=${data.confidence}`);
    return data;
  }

  async rlmExecute(
    request: RlmExecuteRequest,
    identity?: RagIdentity,
  ): Promise<RlmExecuteResponse> {
    this.logger.debug(
      `RLM execute for query: "${request.query}" engagement=${request.engagementId}`,
    );

    const { data } = await firstValueFrom(
      this.httpService.post<RlmExecuteResponse>(
        `${this.baseUrl}/rlm/execute`,
        {
          query: request.query,
          engagement_id: request.engagementId,
          context: request.context,
          max_iterations: request.maxIterations,
          max_depth: request.maxDepth,
          max_sub_calls: request.maxSubCalls,
          app_mode: request.appMode || 'audit',
        },
        this.requestConfig(identity),
      ),
    );

    this.logger.debug(
      `RLM result: status=${data.status} iterations=${data.iterationsUsed}`,
    );
    return data;
  }

  /**
   * Send a file to the engine for async ingestion (POST /ingest/document).
   * Returns the engine's job and document ids for status polling.
   */
  async ingestDocument(
    file: IngestFile,
    fields: IngestFields,
    identity?: RagIdentity,
  ): Promise<IngestResponse> {
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
      file.originalname,
    );
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null && value !== '') {
        form.append(key, String(value));
      }
    }
    const { data } = await firstValueFrom(
      this.httpService.post<IngestResponse>(
        `${this.baseUrl}/ingest/document`,
        form,
        this.requestConfig(identity),
      ),
    );
    this.logger.log(
      `Ingestion queued: job=${data.job_id} document=${data.document_id} file=${file.originalname}`,
    );
    return data;
  }

  async ingestionStatus(
    jobId: string,
    identity?: RagIdentity,
  ): Promise<IngestStatusResponse> {
    const { data } = await firstValueFrom(
      this.httpService.get<IngestStatusResponse>(
        `${this.baseUrl}/ingest/status/${encodeURIComponent(jobId)}`,
        this.requestConfig(identity),
      ),
    );
    return data;
  }

  /** Remove a document's chunks, graph nodes and original from the engine. */
  async deleteDocument(
    ragDocumentId: string,
    identity?: RagIdentity,
  ): Promise<void> {
    await firstValueFrom(
      this.httpService.delete(
        `${this.baseUrl}/ingest/document/${encodeURIComponent(ragDocumentId)}`,
        this.requestConfig(identity),
      ),
    );
  }

  /** GET an engine operations route (service-authenticated, no user identity). */
  async opsGet<T>(path: string): Promise<T> {
    const { data } = await firstValueFrom(
      this.httpService.get<T>(`${this.baseUrl}${path}`, {
        ...this.requestConfig(),
        timeout: 5000,
      }),
    );
    return data;
  }

  /** POST to an engine operations route. */
  async opsPost<T>(path: string, body: unknown): Promise<T> {
    const { data } = await firstValueFrom(
      this.httpService.post<T>(`${this.baseUrl}${path}`, body, {
        ...this.requestConfig(),
        timeout: 5000,
      }),
    );
    return data;
  }

  /**
   * Open the research agent's event stream (POST /agent/query, SSE). Uses
   * fetch rather than HttpService so the body can be relayed as it arrives.
   */
  openAgentStream(
    body: Record<string, unknown>,
    identity: RagIdentity,
    signal: AbortSignal,
  ): Promise<globalThis.Response> {
    return fetch(`${this.baseUrl}/agent/query`, {
      method: 'POST',
      headers: {
        ...this.requestConfig(identity).headers,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(body),
      signal,
    });
  }

  async healthCheck(): Promise<boolean> {
    try {
      const { data } = await firstValueFrom(
        this.httpService.get(`${this.baseUrl}/health`),
      );
      return data?.status === 'ok';
    } catch {
      return false;
    }
  }
}
