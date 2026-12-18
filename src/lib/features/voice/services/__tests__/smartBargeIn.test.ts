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

  it('can confirm again after interrupt or absorb decisions', () => {
    const state = new SmartBargeIn({ confirmMs: 280, maxStreams: 3 });
    state.decide('interrupt', 100);
    expect(state.candidateFrame(true, 132)).toBe(false);
    expect(state.candidateFrame(true, 164)).toBe(false);
    expect(state.candidateFrame(true, 196)).toBe(false);
    expect(state.candidateFrame(true, 228)).toBe(false);
    expect(state.candidateFrame(true, 260)).toBe(false);
    expect(state.candidateFrame(true, 292)).toBe(false);
    expect(state.candidateFrame(true, 324)).toBe(false);
    expect(state.candidateFrame(true, 356)).toBe(false);
    expect(state.candidateFrame(true, 388)).toBe(true);

    state.endpoint(420);
    state.decide('absorb', 500);
    expect(state.candidateFrame(true, 2_501)).toBe(false);
    expect(state.candidateFrame(true, 2_533)).toBe(false);
    expect(state.candidateFrame(true, 2_565)).toBe(false);
    expect(state.candidateFrame(true, 2_597)).toBe(false);
    expect(state.candidateFrame(true, 2_629)).toBe(false);
    expect(state.candidateFrame(true, 2_661)).toBe(false);
    expect(state.candidateFrame(true, 2_693)).toBe(false);
    expect(state.candidateFrame(true, 2_725)).toBe(false);
    expect(state.candidateFrame(true, 2_757)).toBe(true);
  });

  it('covers interrupt, absorb and passthrough outcomes', () => {
    const state = new SmartBargeIn();
    state.decide('interrupt', 100);
    expect(state.getState()).toBe('interrupt');
    state.resetTurn();
    state.decide('absorb', 200);
    expect(state.getState()).toBe('absorb');
    state.resetTurn();
    state.decide('passthrough', 300);
    expect(state.getState()).toBe('passthrough');
  });

  it('requires sustained above-floor frames and supports merge window', () => {
    const state = new SmartBargeIn({ confirmMs: 280, mergeMs: 1_500 });
    expect(state.candidateFrame(false, 100)).toBe(false);
    expect(state.candidateFrame(true, 132)).toBe(false);
    expect(state.candidateFrame(true, 164)).toBe(false);
    expect(state.candidateFrame(true, 196)).toBe(false);
    expect(state.candidateFrame(true, 228)).toBe(false);
    expect(state.candidateFrame(true, 260)).toBe(false);
    expect(state.candidateFrame(true, 292)).toBe(false);
    expect(state.candidateFrame(true, 324)).toBe(false);
    expect(state.candidateFrame(true, 356)).toBe(false);
    expect(state.candidateFrame(true, 388)).toBe(true);
    state.endpoint(420);
    expect(state.isMerging(1_000)).toBe(true);
    for (let i = 0; i < 8; i++) state.candidateFrame(true, 1_000 + i * 32);
    expect(state.candidateFrame(true, 1_256)).toBe(true);
  });
});
