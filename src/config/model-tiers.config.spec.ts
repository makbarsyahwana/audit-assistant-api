import { ChatOpenAI } from '@langchain/openai';
import { buildChatModel, llmMaxTokens } from './model-tiers.config';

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
});
