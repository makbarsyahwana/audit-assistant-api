import { SimpleChatModel } from '@langchain/core/language_models/chat_models';
import { BaseMessage } from '@langchain/core/messages';
import type { ModelTier } from './model-tiers.config';

const ROLE: Record<string, 'system' | 'user' | 'assistant'> = {
  system: 'system',
  human: 'user',
  ai: 'assistant',
};

function text(message: BaseMessage): string {
  const { content } = message;
  if (typeof content === 'string') return content;
  return content
    .map((part) =>
      typeof part === 'string' ? part : 'text' in part ? String(part.text) : '',
    )
    .join('');
}

/**
 * Provider "engine": the API's own LLM calls (follow-up rewriting, thread
 * summaries) run on the RAG engine's tier via POST /llm/complete, so the
 * model choice — including a tier on the Claude Code sign-in — lives in one
 * place.
 */
export class EngineChatModel extends SimpleChatModel {
  constructor(
    private readonly tier: ModelTier,
    private readonly temperature?: number,
  ) {
    super({});
  }

  _llmType(): string {
    return 'engine';
  }

  async _call(messages: BaseMessage[]): Promise<string> {
    const baseUrl = process.env.RAG_ENGINE_URL || 'http://localhost:8001';
    const token = process.env.RAG_ENGINE_SERVICE_TOKEN || '';
    const response = await fetch(`${baseUrl}/llm/complete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        tier: this.tier,
        temperature: this.temperature,
        messages: messages.map((m) => ({
          role: ROLE[m._getType()] ?? 'user',
          content: text(m),
        })),
      }),
    });
    if (!response.ok) {
      throw new Error(`Engine LLM call failed: ${response.status}`);
    }
    const data = (await response.json()) as { content?: unknown };
    return typeof data.content === 'string' ? data.content : '';
  }
}
