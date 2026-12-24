import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFirstTokenGuard } from '../firstTokenGuard';

describe('firstTokenGuard', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('aborts when no chunk arrives in time', () => {
    const guard = createFirstTokenGuard(undefined, 1000);
    vi.advanceTimersByTime(1001);
    expect(guard.signal.aborted).toBe(true);
    expect(guard.timedOut()).toBe(true);
  });

  it('never aborts once a chunk has arrived', () => {
    const guard = createFirstTokenGuard(undefined, 1000);
    vi.advanceTimersByTime(500);
    guard.touch();
    vi.advanceTimersByTime(60_000);
    expect(guard.signal.aborted).toBe(false);
    expect(guard.timedOut()).toBe(false);
    guard.dispose();
  });

  it('follows the parent signal without reporting a timeout', () => {
    const parent = new AbortController();
    const guard = createFirstTokenGuard(parent.signal, 1000);
    parent.abort();
    expect(guard.signal.aborted).toBe(true);
    expect(guard.timedOut()).toBe(false);
    guard.dispose();
  });
});
