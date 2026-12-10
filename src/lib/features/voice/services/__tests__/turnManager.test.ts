import { describe, expect, it } from 'vitest';
import { createTurnManager } from '../turnManager';

describe('turnManager', () => {
  it('a new turn aborts the previous one', () => {
    const tm = createTurnManager();
    const a = tm.begin();
    expect(a.isCurrent()).toBe(true);
    const b = tm.begin();
    expect(a.signal.aborted).toBe(true);
    expect(a.isCurrent()).toBe(false);
    expect(b.isCurrent()).toBe(true);
    expect(b.id).toBeGreaterThan(a.id);
  });

  it('cancel aborts the current turn and leaves none current', () => {
    const tm = createTurnManager();
    const a = tm.begin();
    tm.cancel();
    expect(a.signal.aborted).toBe(true);
    expect(a.isCurrent()).toBe(false);
    expect(tm.currentId).toBe(0);
  });

  it('cancel with no turn is a no-op', () => {
    expect(() => createTurnManager().cancel()).not.toThrow();
  });
});
