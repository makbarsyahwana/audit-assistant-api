import { buildAgenticTrace } from './response.dto';

const step = (q: string) => ({
  action: 'search',
  reasoning: 'r',
  query: q,
  estimatedCompleteness: 0.5,
  timestamp: 't',
});
const critic = (ok: boolean) => ({
  sufficient: ok,
  groundednessScore: 0.8,
  completenessScore: 0.7,
  reason: 'r',
  nextAction: 'synthesize',
});

describe('buildAgenticTrace', () => {
  it('returns nothing for a simple question', () => {
    expect(buildAgenticTrace({ complexity: 'simple' })).toBeUndefined();
  });

  it('keeps only the steps of this question in a multi-turn thread', () => {
    const before = {
      planningSteps: [step('q1')],
      criticEvaluations: [critic(true)],
      rlmTrace: [{ iteration: 1, code: 'a', stdoutMeta: '' }],
      rlmIterations: 1,
    };
    const trace = buildAgenticTrace(
      {
        complexity: 'complex',
        agenticIterations: 2,
        planningSteps: [step('q1'), step('q2a'), step('q2b')],
        criticEvaluations: [critic(true), critic(false)],
        rlmTrace: before.rlmTrace,
        rlmIterations: 1,
      },
      before,
    )!;
    expect(trace.planningSteps.map((s) => s.query)).toEqual(['q2a', 'q2b']);
    expect(trace.criticEvaluations).toHaveLength(1);
    // RLM did not run again: the previous turn's trace is not repeated.
    expect(trace.rlmTrace).toEqual([]);
    expect(trace.rlmIterations).toBe(0);
  });
});
