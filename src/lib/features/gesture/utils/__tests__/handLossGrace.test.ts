import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandLossGrace } from '../handLossGrace';

describe('hand loss grace', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('ends a drag after the hand is lost beyond the grace period', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    const grace = createHandLossGrace(onExpire, 250);
    grace.schedule();

    vi.advanceTimersByTime(249);
    expect(onExpire).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledOnce();
  });

  it('cancels the end when the hand returns during the grace period', () => {
    vi.useFakeTimers();
    const onExpire = vi.fn();
    const grace = createHandLossGrace(onExpire, 250);
    grace.schedule();
    vi.advanceTimersByTime(200);
    grace.cancel();
    vi.advanceTimersByTime(100);

    expect(onExpire).not.toHaveBeenCalled();
  });
});
