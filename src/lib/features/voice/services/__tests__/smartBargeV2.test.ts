import { describe, expect, it } from 'vitest';
import { SmartBargeV2 } from '../smartBargeV2';

describe('SmartBargeV2', () => {
  it('tracks a user turn through classification and answer', () => {
    const state = new SmartBargeV2();
    state.novaSpeaking(1);
    const turnId = state.beginUserTurn(1);
    expect(state.transcribing(turnId)).toBe(true);
    expect(state.classifying(turnId)).toBe(true);
    expect(state.answering(turnId)).toBe(true);
    expect(state.complete(turnId)).toBe(true);
    expect(state.getSnapshot()).toEqual({ state: 'nova-speaking', turnId: 0 });
  });

  it('rejects stale turn transitions and blocks premature volume restoration', () => {
    const state = new SmartBargeV2();
    state.novaSpeaking(1);
    const oldId = state.beginUserTurn(1);
    const newId = state.beginUserTurn(1);
    expect(state.classifying(oldId)).toBe(false);
    expect(state.hasNewerPendingTurn(oldId)).toBe(true);
    expect(state.canRestoreVolume(oldId)).toBe(false);
    expect(state.classifying(newId)).toBe(true);

    state.releaseTurn(oldId);
    expect(state.canRestoreVolume(newId)).toBe(true);
  });

  it('prevents duplicate turn processing and tracks target TTS session', () => {
    const state = new SmartBargeV2();
    state.novaSpeaking(3);
    const turnId = state.beginUserTurn(3);
    state.novaSpeaking(4);
    expect(state.targetTtsSession(turnId)).toBe(3);
    expect(state.markProcessed(turnId)).toBe(true);
    expect(state.markProcessed(turnId)).toBe(false);
  });

  it('promotes an earlier pending ANSWER turn only when no newer turn is pending or answered', () => {
    const state = new SmartBargeV2();
    state.novaSpeaking(1);
    const first = state.beginUserTurn(1);
    const second = state.beginUserTurn(1);
    expect(state.promotePendingTurn(first, 1)).toBe(false);
    state.complete(second);
    expect(state.promotePendingTurn(first, 1)).toBe(true);
    expect(state.answering(first)).toBe(true);
  });

  it('resets to idle', () => {
    const state = new SmartBargeV2();
    state.novaSpeaking(1);
    state.beginUserTurn(1);
    state.reset();
    expect(state.getSnapshot()).toEqual({ state: 'idle', turnId: 0 });
  });
});
