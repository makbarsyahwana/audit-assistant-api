import { ChatOpenAI } from '@langchain/openai';
import { HumanMessage } from '@langchain/core/messages';
import { buildChatModel, llmMaxTokens } from './model-tiers.config';
import { EngineChatModel } from './engine-chat-model';

describe('buildChatModel', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('caps completions at 4096 tokens by default', () => {
    delete process.env.LLM_MAX_TOKENS;
    process.env.OPENROUTER_API_KEY = 'or-test';
    const model = buildChatModel('mid') as ChatOpenAI;
    expect(model.maxTokens).toBe(4096);
  });

  it('honours LLM_MAX_TOKENS and treats 0 as the provider default', () => {
    process.env.LLM_MAX_TOKENS = '1024';
    expect(llmMaxTokens()).toBe(1024);
    process.env.LLM_MAX_TOKENS = '0';
    expect(llmMaxTokens()).toBeUndefined();
  });

  it('sends a tier with provider "engine" to the RAG engine', async () => {
    process.env.SMALL_MODEL_PROVIDER = 'engine';
    process.env.RAG_ENGINE_URL = 'http://engine.test';
    process.env.RAG_ENGINE_SERVICE_TOKEN = 'svc';
    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ content: 'standalone question' })),
      );
    const model = buildChatModel('small', 0);
    expect(model).toBeInstanceOf(EngineChatModel);
    const reply = await model.invoke([
      new HumanMessage('and who approves it?'),
    ]);
    expect(reply.content).toBe('standalone question');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://engine.test/llm/complete');
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer svc',
    });
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({
      tier: 'small',
      messages: [{ role: 'user', content: 'and who approves it?' }],
    });
    fetchMock.mockRestore();
  });
});
