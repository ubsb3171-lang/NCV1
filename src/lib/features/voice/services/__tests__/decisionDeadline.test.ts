import { afterEach, describe, expect, it, vi } from 'vitest';
import { DecisionDeadline } from '../decisionDeadline';

describe('DecisionDeadline', () => {
  afterEach(() => vi.useRealTimers());

  it('clears the timeout as soon as the decision tag resolves', () => {
    vi.useFakeTimers();
    const abort = vi.fn();
    const deadline = new DecisionDeadline(4_000, abort);
    deadline.resolve();
    vi.advanceTimersByTime(4_000);
    expect(abort).not.toHaveBeenCalled();
  });
});
