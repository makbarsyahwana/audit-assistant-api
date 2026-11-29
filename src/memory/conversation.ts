import {
  AIMessage,
  BaseMessage,
  HumanMessage,
  SystemMessage,
} from '@langchain/core/messages';
import { applyMessageTrimming, buildSummaryPrompt } from './trimming';

/** Marks the system message that carries the rolling summary of older turns. */
export const SUMMARY_PREFIX = 'Conversation summary: ';

/** How many recent turns the follow-up rewriter sees verbatim. */
const CONDENSE_TURNS = 3;
const MAX_STANDALONE_QUERY_CHARS = 600;

/** Minimal chat-model surface used here (keeps tests free of LangChain clients). */
export interface ChatModelLike {
  invoke(messages: BaseMessage[]): Promise<{ content: unknown }>;
}

export interface Turn {
  question: string;
  answer: string;
}

function text(message: BaseMessage): string {
  return typeof message.content === 'string'
    ? message.content
    : JSON.stringify(message.content);
}

export function isSummaryMessage(message: BaseMessage): boolean {
  return (
    message instanceof SystemMessage && text(message).startsWith(SUMMARY_PREFIX)
  );
}

/**
 * Split a thread into the rolling summary and the completed turns before the
 * current question (the last HumanMessage).
 */
export function priorContext(messages: BaseMessage[]): {
  summary?: string;
  turns: Turn[];
} {
  const summaryMsg = [...messages].reverse().find(isSummaryMessage);
  const summary = summaryMsg
    ? text(summaryMsg).slice(SUMMARY_PREFIX.length)
    : undefined;

  const conversation = messages.filter(
    (m) => m instanceof HumanMessage || m instanceof AIMessage,
  );
  // Drop the current (last) question; pair earlier questions with answers.
  const lastHuman = conversation
    .map((m) => m instanceof HumanMessage)
    .lastIndexOf(true);
  const earlier =
    lastHuman >= 0 ? conversation.slice(0, lastHuman) : conversation;

  const turns: Turn[] = [];
  for (let i = 0; i < earlier.length; i++) {
    if (earlier[i] instanceof HumanMessage) {
      const next = earlier[i + 1];
      turns.push({
        question: text(earlier[i]),
        answer: next instanceof AIMessage ? text(next) : '',
      });
    }
  }
  return { summary, turns };
}

export function buildCondensePrompt(
  query: string,
  summary: string | undefined,
  turns: Turn[],
) {
  const recent = turns
    .slice(-CONDENSE_TURNS)
    .map((t) => `User: ${t.question}\nAssistant: ${t.answer.slice(0, 600)}`)
    .join('\n\n');
  return [
    new SystemMessage(
      "Rewrite the user's latest question so it can be understood without the conversation. " +
        'Resolve pronouns and references ("it", "that control", "the second one") using the ' +
        'history. Keep the original language, terms and any document or control names. ' +
        'If the question is already self-contained, return it unchanged. ' +
        'Reply with the rewritten question only.',
    ),
    new HumanMessage(
      `${summary ? `Earlier conversation (summary): ${summary}\n\n` : ''}` +
        `Recent conversation:\n${recent}\n\nLatest question: ${query}`,
    ),
  ];
}

/** Accept the model's rewrite only if it looks like a single question. */
export function sanitizeStandaloneQuery(
  candidate: unknown,
  fallback: string,
): string {
  if (typeof candidate !== 'string') return fallback;
  const cleaned = candidate
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/^(rewritten question|question)\s*:\s*/i, '')
    .trim();
  if (
    !cleaned ||
    cleaned.length > MAX_STANDALONE_QUERY_CHARS ||
    cleaned.includes('\n\n')
  ) {
    return fallback;
  }
  return cleaned;
}

/**
 * Rewrite a follow-up into a standalone question. Returns the original query
 * (and makes no LLM call) when there is no earlier context.
 */
export async function condenseQuery(
  query: string,
  messages: BaseMessage[],
  model: ChatModelLike,
): Promise<{ query: string; rewritten: boolean }> {
  const { summary, turns } = priorContext(messages);
  if (turns.length === 0 && !summary) return { query, rewritten: false };
  const response = await model.invoke(
    buildCondensePrompt(query, summary, turns),
  );
  const standalone = sanitizeStandaloneQuery(response.content, query);
  return { query: standalone, rewritten: standalone !== query };
}

/**
 * Decide what to drop from a thread that grew past the trim limits.
 * Old summary messages are always replaced by the new one.
 */
export function planTrim(
  messages: BaseMessage[],
  options: { maxTurns?: number; maxTokens?: number } = {},
): { trimmed: boolean; drop: BaseMessage[]; previousSummary?: string } {
  const { messages: kept, trimmed } = applyMessageTrimming(messages, options);
  if (!trimmed) return { trimmed: false, drop: [] };
  const keptSet = new Set(kept.filter((m) => !isSummaryMessage(m)));
  const drop = messages.filter((m) => !keptSet.has(m));
  return {
    trimmed: true,
    drop,
    previousSummary: priorContext(messages).summary,
  };
}

/** Fold dropped turns (and the previous summary) into one new summary. */
export async function summarizeDropped(
  drop: BaseMessage[],
  previousSummary: string | undefined,
  model: ChatModelLike,
): Promise<string> {
  const turns = drop.filter((m) => !isSummaryMessage(m));
  const prompt =
    (previousSummary ? `Summary so far: ${previousSummary}\n\n` : '') +
    buildSummaryPrompt(turns);
  const response = await model.invoke([new HumanMessage(prompt)]);
  return typeof response.content === 'string'
    ? response.content.trim()
    : JSON.stringify(response.content);
}
