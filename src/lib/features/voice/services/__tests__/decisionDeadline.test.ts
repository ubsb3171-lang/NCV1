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

  it('aborts after four seconds when no decision tag arrives', () => {
    vi.useFakeTimers();
    const abort = vi.fn();
    new DecisionDeadline(4_000, abort);
    vi.advanceTimersByTime(3_999);
    expect(abort).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(abort).toHaveBeenCalledTimes(1);
  });
});
