import { guardrailsNode } from './guardrails.node';
import { AuditQueryStateType } from '../state/audit-query.state';

function makeState(
  overrides: Partial<AuditQueryStateType> = {},
): AuditQueryStateType {
  return {
    answer: 'Changes need CAB approval [CITE:c1].',
    citations: [{ chunkId: 'c1' }],
    confidence: 0.8,
    abstained: false,
    abstainReason: '',
    agentSteps: [],
    ...overrides,
  } as unknown as AuditQueryStateType;
}

describe('guardrailsNode', () => {
  it('passes a cited, confident answer through untouched', async () => {
    const result = await guardrailsNode(makeState());
    expect(result.guardrailPassed).toBe(true);
    expect(result.answer).toBeUndefined();
    expect(result.abstained).toBeUndefined();
  });

  it('blocks low-confidence answers and records low_confidence', async () => {
    const result = await guardrailsNode(makeState({ confidence: 0.1 }));
    expect(result.guardrailPassed).toBe(false);
    expect(result.abstained).toBe(true);
    expect(result.abstainReason).toBe('low_confidence');
    expect(result.confidence).toBe(0);
  });

  it('blocks secrets and records guardrail_blocked', async () => {
    const result = await guardrailsNode(
      makeState({ answer: 'Use password: hunter2 for the service account.' }),
    );
    expect(result.guardrailPassed).toBe(false);
    expect(result.abstainReason).toBe('guardrail_blocked');
  });

  it('catches the same secret on every call (global regex state is reset)', async () => {
    const state = makeState({ answer: 'api_key=abc123 and more text' });
    const first = await guardrailsNode(state);
    const second = await guardrailsNode(state);
    expect(first.guardrailPassed).toBe(false);
    expect(second.guardrailPassed).toBe(false);
  });
});
