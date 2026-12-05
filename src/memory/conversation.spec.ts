import {
  AIMessage,
  HumanMessage,
  RemoveMessage,
  SystemMessage,
} from '@langchain/core/messages';
import {
  SUMMARY_PREFIX,
  condenseQuery,
  planTrim,
  priorContext,
  sanitizeStandaloneQuery,
  summarizeDropped,
} from './conversation';
import { createContextualizeNode } from '../nodes/contextualize.node';
import { ChatService } from '../chat/chat.service';

const model = (content: unknown) => ({
  invoke: jest.fn().mockResolvedValue({ content }),
});

function thread(turns: number, current?: string) {
  const msgs = [];
  for (let i = 1; i <= turns; i++) {
    msgs.push(new HumanMessage({ content: `question ${i}`, id: `h${i}` }));
    msgs.push(new AIMessage({ content: `answer ${i}`, id: `a${i}` }));
  }
  if (current) msgs.push(new HumanMessage({ content: current, id: 'current' }));
  return msgs;
}

describe('priorContext', () => {
  it('pairs earlier questions with answers and skips the current question', () => {
    const { turns, summary } = priorContext([
      new SystemMessage(`${SUMMARY_PREFIX}Discussed CHG-01.`),
      ...thread(2, 'and the second one?'),
    ]);
    expect(summary).toBe('Discussed CHG-01.');
    expect(turns).toEqual([
      { question: 'question 1', answer: 'answer 1' },
      { question: 'question 2', answer: 'answer 2' },
    ]);
  });
});

describe('condenseQuery', () => {
  it('makes no LLM call for a first question', async () => {
    const llm = model('ignored');
    const result = await condenseQuery(
      'What is CHG-01?',
      thread(0, 'What is CHG-01?'),
      llm,
    );
    expect(result).toEqual({ query: 'What is CHG-01?', rewritten: false });
    expect(llm.invoke).not.toHaveBeenCalled();
  });

  it('rewrites a follow-up using the history', async () => {
    const llm = model(
      'Who owns control CHG-02 in the change management policy?',
    );
    const result = await condenseQuery(
      'who owns it?',
      thread(1, 'who owns it?'),
      llm,
    );
    expect(result.rewritten).toBe(true);
    expect(result.query).toMatch(/CHG-02/);
    const prompt = llm.invoke.mock.calls[0][0][1].content as string;
    expect(prompt).toContain('User: question 1');
    expect(prompt).toContain('Latest question: who owns it?');
  });
});

describe('sanitizeStandaloneQuery', () => {
  it('strips quotes and labels', () => {
    expect(
      sanitizeStandaloneQuery('"Question: Who approves changes?"', 'x'),
    ).toBe('Who approves changes?');
  });

  it('falls back on empty, multi-paragraph or oversized output', () => {
    expect(sanitizeStandaloneQuery('', 'orig')).toBe('orig');
    expect(sanitizeStandaloneQuery('a\n\nb', 'orig')).toBe('orig');
    expect(sanitizeStandaloneQuery('x'.repeat(700), 'orig')).toBe('orig');
    expect(sanitizeStandaloneQuery({ not: 'text' }, 'orig')).toBe('orig');
  });
});

describe('contextualize node', () => {
  it('keeps the original question for the audit log', async () => {
    const node = createContextualizeNode(() =>
      model('Who owns control CHG-02?'),
    );
    const result = await node({
      query: 'who owns it?',
      messages: thread(1, 'who owns it?'),
    } as any);
    expect(result.query).toBe('Who owns control CHG-02?');
    expect(result.originalQuery).toBe('who owns it?');
    expect(result.agentSteps![0].metadata).toMatchObject({ rewritten: true });
  });

  it('answers the question as asked when the rewrite fails', async () => {
    const node = createContextualizeNode(() => ({
      invoke: jest.fn().mockRejectedValue(new Error('no key')),
    }));
    const result = await node({
      query: 'who owns it?',
      messages: thread(1, 'who owns it?'),
    } as any);
    expect(result.query).toBe('who owns it?');
    expect(result.agentSteps![0].metadata).toMatchObject({
      rewritten: false,
      error: 'no key',
    });
  });
});

describe('thread compaction', () => {
  it('does nothing for short threads', () => {
    expect(planTrim(thread(3)).trimmed).toBe(false);
  });

  it('drops the oldest turns and replaces an old summary', () => {
    const oldSummary = new SystemMessage({
      content: `${SUMMARY_PREFIX}old`,
      id: 's0',
    });
    const plan = planTrim([oldSummary, ...thread(25)], {
      maxTurns: 20,
      maxTokens: 100000,
    });
    expect(plan.trimmed).toBe(true);
    expect(plan.previousSummary).toBe('old');
    const ids = plan.drop.map((m) => m.id);
    expect(ids).toContain('s0');
    expect(ids).toContain('h1');
    expect(ids).toContain('a5');
    expect(ids).not.toContain('h6');
  });

  it('folds the previous summary into the new one', async () => {
    const llm = model('New summary.');
    const summary = await summarizeDropped(
      thread(2),
      'Earlier: scope agreed.',
      llm,
    );
    expect(summary).toBe('New summary.');
    expect(llm.invoke.mock.calls[0][0][0].content).toContain(
      'Summary so far: Earlier: scope agreed.',
    );
  });

  it('removes dropped messages and writes one summary message to the checkpoint', async () => {
    const service = new ChatService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const graph = { updateState: jest.fn().mockResolvedValue(undefined) };
    await service.compactThread(
      graph,
      'thread-1',
      thread(25),
      model('Summary of turns 1-5.'),
    );

    const [config, values] = graph.updateState.mock.calls[0];
    expect(config).toEqual({ configurable: { thread_id: 'thread-1' } });
    const removals = values.messages.filter(
      (m: unknown) => m instanceof RemoveMessage,
    );
    const summaries = values.messages.filter(
      (m: unknown) => m instanceof SystemMessage,
    );
    expect(removals).toHaveLength(10);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].content).toBe(`${SUMMARY_PREFIX}Summary of turns 1-5.`);
  });

  it('still trims when summarizing fails', async () => {
    const service = new ChatService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const graph = { updateState: jest.fn().mockResolvedValue(undefined) };
    await service.compactThread(graph, 'thread-1', thread(25), {
      invoke: jest.fn().mockRejectedValue(new Error('timeout')),
    });
    const [, values] = graph.updateState.mock.calls[0];
    expect(
      values.messages.every((m: unknown) => m instanceof RemoveMessage),
    ).toBe(true);
  });
});
