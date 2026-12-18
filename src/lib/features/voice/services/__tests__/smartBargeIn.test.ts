import { describe, expect, it } from 'vitest';
import { SmartBargeIn } from '../smartBargeIn';

describe('SmartBargeIn', () => {
  it('moves through candidate, capture and decision states', () => {
    const state = new SmartBargeIn({ confirmMs: 280, maxStreams: 3 });
    expect(state.candidate(96, 100)).toBe(false);
    expect(state.getState()).toBe('candidate');
    expect(state.candidate(280, 300)).toBe(true);
    expect(state.getState()).toBe('shadow-capturing');
    state.endpoint();
    expect(state.getState()).toBe('deciding');
    state.decide('interrupt', 500);
    expect(state.getState()).toBe('interrupt');
  });

  it('caps streams per turn and resets them', () => {
    const state = new SmartBargeIn({ confirmMs: 280, maxStreams: 1 });
    expect(state.candidate(280, 100)).toBe(true);
    expect(state.candidate(280, 200)).toBe(false);
    state.resetTurn();
    expect(state.candidate(280, 300)).toBe(true);
  });

  it('cools down after an absorbed false start', () => {
    const state = new SmartBargeIn({ confirmMs: 280, maxStreams: 3 });
    expect(state.candidate(280, 100)).toBe(true);
    state.endpoint();
    state.decide('absorb', 300);
    expect(state.candidate(280, 500)).toBe(false);
    expect(state.candidate(280, 2_301)).toBe(true);
  });
});
