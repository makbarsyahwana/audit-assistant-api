import { of } from 'rxjs';
import { RagClientService, identityFromState } from './rag-client.service';

function makeClient(token = 'svc-secret') {
  const http = {
    post: jest.fn().mockReturnValue(of({ data: { chunks: [] } })),
    get: jest
      .fn()
      .mockReturnValue(of({ data: { job_id: 'j', status: 'completed' } })),
    delete: jest.fn().mockReturnValue(of({ data: { deleted: true } })),
  } as any;
  const values: Record<string, string> = {
    'ragEngine.url': 'http://rag:8001',
    'ragEngine.serviceToken': token,
  };
  const config = {
    get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as any;
  return { client: new RagClientService(http, config), http };
}

describe('RagClientService service auth', () => {
  it('sends the bearer token and identity headers on every call', async () => {
    const { client, http } = makeClient();
    await client.retrieve(
      { query: 'q', engagementId: 'eng-1' },
      { userId: 'u1', role: 'AUDITOR', engagementIds: ['eng-1'] },
    );
    const config = http.post.mock.calls[0][2];
    expect(config.headers).toEqual({
      Authorization: 'Bearer svc-secret',
      'X-User-Id': 'u1',
      'X-User-Role': 'AUDITOR',
      'X-Engagement-Ids': 'eng-1',
    });
  });

  it('omits Authorization when no token is configured (local dev)', () => {
    const { client } = makeClient('');
    expect(client.requestConfig().headers).toEqual({});
  });

  it('builds identity from graph state', () => {
    expect(
      identityFromState({
        userId: 'u1',
        userRole: 'ADMIN',
        engagementId: 'eng-9',
      }),
    ).toEqual({ userId: 'u1', role: 'ADMIN', engagementIds: ['eng-9'] });
  });
});

describe('RagClientService ingestion', () => {
  it('posts the file as multipart with only the set fields', async () => {
    const { client, http } = makeClient();
    http.post.mockReturnValueOnce(
      of({ data: { job_id: 'j1', document_id: 'd1' } }),
    );
    const result = await client.ingestDocument(
      {
        buffer: Buffer.from('abc'),
        originalname: 'a.pdf',
        mimetype: 'application/pdf',
      },
      { engagement_id: 'eng-1', doc_type: 'policy', jurisdiction: undefined },
      { engagementIds: ['eng-1'] },
    );

    const [url, form] = http.post.mock.calls[0];
    expect(url).toBe('http://rag:8001/ingest/document');
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('engagement_id')).toBe('eng-1');
    expect(form.get('doc_type')).toBe('policy');
    expect(form.has('jurisdiction')).toBe(false);
    expect((form.get('file') as File).name).toBe('a.pdf');
    expect(result.job_id).toBe('j1');
  });

  it('polls job status and deletes by engine document id', async () => {
    const { client, http } = makeClient();
    await client.ingestionStatus('job 1');
    expect(http.get.mock.calls[0][0]).toBe(
      'http://rag:8001/ingest/status/job%201',
    );
    await client.deleteDocument('rag-1', { engagementIds: ['eng-1'] });
    expect(http.delete.mock.calls[0][0]).toBe(
      'http://rag:8001/ingest/document/rag-1',
    );
    expect(http.delete.mock.calls[0][1].headers['X-Engagement-Ids']).toBe(
      'eng-1',
    );
  });
});
