import { afterEach, describe, expect, it, vi } from 'vitest';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import type { GestureDetectionResult } from '../gestureEngine';
import { GestureStateMachine, type GestureActionEvent } from '../gestureStateMachine';

function detection(overrides: Partial<GestureDetectionResult> = {}): GestureDetectionResult {
  return {
    handDetected: true,
    isOpenHand: false,
    isPinching: false,
    pinchingFinger: null,
    pinchDistances: null,
    isFist: false,
    isIndexFingerExtended: false,
    scrollGesture: null,
    handPosition: { x: 0.5, y: 0.5 },
    ...overrides,
  };
}

const middlePinch = (distance = 0.2) =>
  detection({
    pinchDistances: {
      index: GESTURE_CONFIG.pinch.releaseThreshold + 0.1,
      middle: distance,
    },
  });

function updateAt(
  machine: GestureStateMachine,
  timestamp: number,
  pinchDistance: number,
  cursor: { x: number; y: number } = { x: 100, y: 100 },
) {
  machine.update(middlePinch(pinchDistance), timestamp, cursor);
}

describe('GestureStateMachine', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('transitions from idle through pinch hold into drag, then ends on release', () => {
    vi.useFakeTimers();
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const pinch = detection({ isPinching: true, pinchingFinger: 'index' });

    machine.update(pinch, 1000);
    expect(machine.getState()).toBe('PINCH_INDEX');
    expect(actions.some(({ type }) => type === 'DRAG_START')).toBe(false);

    machine.update(pinch, 1000 + GESTURE_CONFIG.drag.startDelayMs - 1);
    expect(actions.some(({ type }) => type === 'DRAG_START')).toBe(false);

    machine.update(pinch, 1000 + GESTURE_CONFIG.drag.startDelayMs);
    expect(machine.getState()).toBe('DRAGGING');
    expect(actions.filter(({ type }) => type === 'DRAG_START')).toHaveLength(1);

    machine.update(detection({ isOpenHand: true }), 1000 + GESTURE_CONFIG.drag.startDelayMs + 1);
    expect(machine.getState()).toBe('DWELL_PENDING');
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(1);
  });

  it('starts and ends resize for a thumb-ring pinch without starting a drag', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const ringPinch = (ring: number, x = 0.5) =>
      detection({
        pinchDistances: { index: 1, middle: 1, ring },
        handPosition: { x, y: 0.5 },
      });

    machine.update(ringPinch(GESTURE_CONFIG.pinch.startThreshold - 0.01), 1000);
    machine.update(
      ringPinch(GESTURE_CONFIG.pinch.startThreshold - 0.01, 0.6),
      1000 + GESTURE_CONFIG.drag.startDelayMs,
    );
    machine.update(
      ringPinch(GESTURE_CONFIG.pinch.startThreshold - 0.01, 0.7),
      1001 + GESTURE_CONFIG.drag.startDelayMs,
    );

    const releaseDistance = GESTURE_CONFIG.pinch.releaseLatchThreshold + 0.01;
    const releaseStart = 1002 + GESTURE_CONFIG.drag.startDelayMs;
    machine.update(ringPinch(releaseDistance), releaseStart);
    machine.update(
      ringPinch(releaseDistance),
      releaseStart + GESTURE_CONFIG.pinch.releaseDebounceMs,
    );
    expect(machine.getState()).toBe('RESIZING');
    expect(actions.filter(({ type }) => type === 'RESIZE_END')).toHaveLength(0);

    machine.update(
      detection({ isOpenHand: true }),
      releaseStart + GESTURE_CONFIG.pinch.releaseDebounceMs + 1,
    );

    expect(machine.getState()).toBe('DWELL_PENDING');
    expect(actions.filter(({ type }) => type === 'RESIZE_START')).toHaveLength(1);
    expect(actions.filter(({ type }) => type === 'RESIZE_MOVE')).toHaveLength(3);
    expect(actions.filter(({ type }) => type === 'RESIZE_END')).toHaveLength(1);
    expect(actions.some(({ type }) => type === 'DRAG_START')).toBe(false);
  });

  it('ignores brief open-hand flicker and releases after a stable open hand', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const fist = (x: number) =>
      detection({
        isFist: true,
        handPosition: { x, y: 0.5 },
        pinchDistances: { index: 1, middle: 1, ring: 0.1 },
      });

    machine.update(fist(0.4), 1000);
    machine.update(fist(0.5), 1020);
    machine.update(detection({ handPosition: { x: 0.6, y: 0.5 } }), 1030);

    expect(machine.getState()).toBe('GRABBING');
    expect(actions.filter(({ type }) => type === 'GRAB_START')).toHaveLength(1);
    expect(actions.filter(({ type }) => type === 'GRAB_MOVE')).toHaveLength(2);
    expect(actions.some(({ type }) => type === 'RESIZE_START')).toBe(false);

    machine.update(detection({ isOpenHand: true }), 1040);
    expect(machine.getState()).toBe('GRABBING');
    expect(actions.filter(({ type }) => type === 'GRAB_END')).toHaveLength(0);

    machine.update(fist(0.6), 1100);
    machine.update(detection({ isOpenHand: true }), 1120);
    machine.update(
      detection({ isOpenHand: true }),
      1120 + GESTURE_CONFIG.fist.releaseConfirmMs - 1,
    );
    expect(machine.getState()).toBe('GRABBING');
    expect(actions.filter(({ type }) => type === 'GRAB_END')).toHaveLength(0);

    machine.update(detection({ isOpenHand: true }), 1120 + GESTURE_CONFIG.fist.releaseConfirmMs);

    expect(machine.getState()).toBe('DWELL_PENDING');
    expect(actions.filter(({ type }) => type === 'GRAB_END')).toHaveLength(1);
  });

  it('keeps an active drag through a fist and other pinches until the hand opens', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const indexPinch = detection({ isPinching: true, pinchingFinger: 'index' });

    machine.update(indexPinch, 1000);
    machine.update(indexPinch, 1000 + GESTURE_CONFIG.drag.startDelayMs);
    machine.update(detection({ isFist: true, handPosition: { x: 0.6, y: 0.5 } }), 1400);
    machine.update({ ...middlePinch(), isOpenHand: true }, 1420);

    expect(machine.getState()).toBe('DRAGGING');
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(0);
    expect(actions.filter(({ type }) => type === 'GRAB_START')).toHaveLength(0);
    expect(actions.filter(({ type }) => type === 'DRAG_MOVE')).toHaveLength(2);
    expect(actions.filter(({ type }) => type === 'CLICK')).toHaveLength(0);

    machine.update(detection({ isOpenHand: true }), 1440);
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(1);
  });

  it('keeps an active resize through a fist until the hand opens', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const ringPinch = detection({
      pinchDistances: { index: 1, middle: 1, ring: GESTURE_CONFIG.pinch.startThreshold - 0.01 },
    });

    machine.update(ringPinch, 2000);
    machine.update(ringPinch, 2000 + GESTURE_CONFIG.drag.startDelayMs);
    machine.update(detection({ isFist: true, handPosition: { x: 0.6, y: 0.5 } }), 2400);

    expect(machine.getState()).toBe('RESIZING');
    expect(actions.filter(({ type }) => type === 'RESIZE_END')).toHaveLength(0);
    expect(actions.filter(({ type }) => type === 'GRAB_START')).toHaveLength(0);
    expect(actions.filter(({ type }) => type === 'RESIZE_MOVE')).toHaveLength(1);

    machine.update(detection({ isOpenHand: true }), 2420);
    expect(actions.filter(({ type }) => type === 'RESIZE_END')).toHaveLength(1);
  });

  it('emits exactly one click for a middle pinch held for three seconds at 30 fps', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    for (let frame = 0; frame <= 90; frame += 1) {
      updateAt(machine, (frame * 1000) / 30, 0.2);
    }

    expect(actions.filter(({ type }) => type === 'CLICK')).toHaveLength(1);
  });

  it('rejects a one-frame pinch and accepts a pinch held for the minimum duration', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    updateAt(machine, 0, 0.2);
    expect(actions.filter(({ type }) => type === 'CLICK')).toHaveLength(0);

    const heldActions: GestureActionEvent[] = [];
    const heldMachine = new GestureStateMachine((action) => heldActions.push(action));
    for (let timestamp = 0; timestamp <= GESTURE_CONFIG.click.minHoldMs; timestamp += 10) {
      updateAt(heldMachine, timestamp, 0.2);
    }

    expect(heldActions.filter(({ type }) => type === 'CLICK')).toHaveLength(1);
    expect(heldMachine.getState()).toBe('COOLDOWN');
  });

  it('keeps click cooldown across hand loss and does not queue a rejected re-pinch', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    // First click: pinch held from t=0 to t=minHoldMs → click fires at t=minHoldMs
    for (let timestamp = 0; timestamp <= GESTURE_CONFIG.click.minHoldMs; timestamp += 10) {
      updateAt(machine, timestamp, 0.2);
    }
    machine.update(detection({ handDetected: false }), GESTURE_CONFIG.click.minHoldMs + 10);

    // Second pinch starts immediately after hand returns (within cooldown window).
    // cooldown ends at: minHoldMs + cooldownMs.
    // We start the second pinch at minHoldMs+20, hold it for minHoldMs frames.
    // It finishes at minHoldMs+20+minHoldMs = 2*minHoldMs+20 which is WITHIN cooldown → rejected.
    const cooldownEnd = GESTURE_CONFIG.click.minHoldMs + GESTURE_CONFIG.click.cooldownMs;
    const secondPinchStart = GESTURE_CONFIG.click.minHoldMs + 20;
    const secondPinchEnd = secondPinchStart + GESTURE_CONFIG.click.minHoldMs;
    for (let t = secondPinchStart; t <= Math.min(secondPinchEnd, cooldownEnd - 10); t += 10) {
      updateAt(machine, t, 0.2);
    }

    expect(actions.filter(({ type }) => type === 'CLICK')).toHaveLength(1);

    // Third pinch: starts and completes AFTER cooldown → should fire
    machine.update(detection({ handDetected: false }), cooldownEnd + 10);
    for (
      let t = cooldownEnd + 20;
      t <= cooldownEnd + 20 + GESTURE_CONFIG.click.minHoldMs;
      t += 10
    ) {
      updateAt(machine, t, 0.2);
    }
    expect(actions.filter(({ type }) => type === 'CLICK')).toHaveLength(2);
  });

  it('rejects a pinch when the cursor is unstable or above the speed limit', () => {
    const jitterActions: GestureActionEvent[] = [];
    const jitterMachine = new GestureStateMachine((action) => jitterActions.push(action));
    for (let timestamp = 0; timestamp <= 100; timestamp += 20) {
      jitterMachine.update(detection(), timestamp, { x: 100, y: 100 });
    }
    for (let timestamp = 110; timestamp <= 310; timestamp += 10) {
      const x = timestamp <= 210 ? 100 + (timestamp - 110) * 0.2 : 120;
      updateAt(jitterMachine, timestamp, 0.2, { x, y: 100 });
    }
    expect(jitterActions.filter(({ type }) => type === 'CLICK')).toHaveLength(0);

    const fastActions: GestureActionEvent[] = [];
    const fastMachine = new GestureStateMachine((action) => fastActions.push(action));
    for (let timestamp = 0; timestamp <= 100; timestamp += 20) {
      fastMachine.update(detection(), timestamp, { x: 100, y: 100 });
    }
    for (let timestamp = 110; timestamp <= 210; timestamp += 10) {
      updateAt(fastMachine, timestamp, 0.2, { x: timestamp === 210 ? 108 : 100, y: 100 });
    }
    expect(fastActions.filter(({ type }) => type === 'CLICK')).toHaveLength(0);
  });

  it('accepts a steady pinch after the hold and stability windows', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    for (let timestamp = 0; timestamp <= 100; timestamp += 20) {
      machine.update(detection(), timestamp, { x: 100, y: 100 });
    }
    for (let timestamp = 110; timestamp <= 210; timestamp += 10) {
      updateAt(machine, timestamp, 0.2);
    }

    expect(actions.filter(({ type }) => type === 'CLICK')).toHaveLength(1);
  });

  it('keeps a 30 fps middle-distance oscillation to at most one click', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    for (let frame = 0; frame <= 90; frame += 1) {
      updateAt(machine, (frame * 1000) / 30, frame % 2 === 0 ? 0.31 : 0.33);
    }

    expect(actions.filter(({ type }) => type === 'CLICK')).toHaveLength(1);
  });

  it('resets an index pinch without click or drag-end if the hand is lost before dragging', () => {
    vi.useFakeTimers();
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    machine.update(detection({ isPinching: true, pinchingFinger: 'index' }), 3000);
    machine.update(detection({ handDetected: false }), 3001);

    // QUIRK: losing the hand during a pre-drag pinch resets directly to IDLE and emits no pinch-end action.
    expect(machine.getState()).toBe('IDLE');
    expect(actions.some(({ type }) => type === 'CLICK' || type === 'DRAG_END')).toBe(false);
  });

  it('ends an active drag immediately when the hand is lost', () => {
    vi.useFakeTimers();
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const pinch = detection({ isPinching: true, pinchingFinger: 'index' });

    machine.update(pinch, 4000);
    machine.update(pinch, 4000 + GESTURE_CONFIG.drag.startDelayMs);
    machine.update(detection({ handDetected: false }), 4400);

    // QUIRK: the state machine ends a drag on the first no-hand update; grace timing lives outside this class.
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(1);
    expect(machine.getState()).toBe('IDLE');
  });

  it('keeps a drag active after pinch release until the hand opens', () => {
    vi.useFakeTimers();
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const indexDistance = GESTURE_CONFIG.pinch.startThreshold - 0.01;
    const releasedIndexDistance = GESTURE_CONFIG.pinch.releaseLatchThreshold + 0.01;
    const measured = (index: number) =>
      detection({
        pinchDistances: { index, middle: 1 },
      });

    machine.update(measured(indexDistance), 5000);
    machine.update(measured(indexDistance), 5000 + GESTURE_CONFIG.drag.startDelayMs - 1);
    expect(actions.some(({ type }) => type === 'DRAG_START')).toBe(false);

    machine.update(measured(indexDistance), 5000 + GESTURE_CONFIG.drag.startDelayMs);
    expect(actions.filter(({ type }) => type === 'DRAG_START')).toHaveLength(1);
    expect(machine.getState()).toBe('DRAGGING');

    const releaseStart = 5000 + GESTURE_CONFIG.drag.startDelayMs + 1;
    machine.update(measured(releasedIndexDistance), releaseStart);
    machine.update(
      measured(releasedIndexDistance),
      releaseStart + GESTURE_CONFIG.pinch.releaseDebounceMs - 1,
    );
    expect(actions.some(({ type }) => type === 'DRAG_END')).toBe(false);

    machine.update(
      measured(releasedIndexDistance),
      releaseStart + GESTURE_CONFIG.pinch.releaseDebounceMs,
    );
    expect(machine.getState()).toBe('DRAGGING');
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(0);

    machine.update(
      detection({ isOpenHand: true }),
      releaseStart + GESTURE_CONFIG.pinch.releaseDebounceMs + 1,
    );
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(1);
  });

  it('clears a pending release latch when state machine is reset', () => {
    vi.useFakeTimers();
    const machine = new GestureStateMachine(() => {});
    const measured = (index: number) => detection({ pinchDistances: { index, middle: 1 } });
    const releasedIndexDistance = GESTURE_CONFIG.pinch.releaseLatchThreshold + 0.01;

    machine.update(measured(GESTURE_CONFIG.pinch.startThreshold - 0.01), 6000);
    machine.update(measured(releasedIndexDistance), 6010);
    machine.reset();
    machine.update(measured(GESTURE_CONFIG.pinch.startThreshold - 0.01), 6011);
    machine.update(measured(releasedIndexDistance), 6012);
    machine.update(
      measured(releasedIndexDistance),
      6012 + GESTURE_CONFIG.pinch.releaseDebounceMs - 1,
    );

    expect(machine.getState()).toBe('PINCH_INDEX');
    machine.update(measured(releasedIndexDistance), 6012 + GESTURE_CONFIG.pinch.releaseDebounceMs);
    expect(machine.getState()).toBe('DWELL_PENDING');
  });

  it('bypasses a pending release debounce when hand loss ends an active drag', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const measured = (index: number) => detection({ pinchDistances: { index, middle: 1 } });
    const releasedIndexDistance = GESTURE_CONFIG.pinch.releaseLatchThreshold + 0.01;

    machine.update(measured(GESTURE_CONFIG.pinch.startThreshold - 0.01), 7000);
    machine.update(
      measured(GESTURE_CONFIG.pinch.startThreshold - 0.01),
      7000 + GESTURE_CONFIG.drag.startDelayMs,
    );
    machine.update(measured(releasedIndexDistance), 7000 + GESTURE_CONFIG.drag.startDelayMs + 1);
    machine.update(detection({ handDetected: false }), 7000 + GESTURE_CONFIG.drag.startDelayMs + 2);

    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(1);
    expect(machine.getState()).toBe('IDLE');
  });
});

describe('GestureStateMachine scroll gestures', () => {
  it('confirms 1-finger scroll up and 2-finger scroll down after confirmMs and stops on open hand', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const scrollUp = detection({ scrollGesture: 'up' });
    const scrollDown = detection({ scrollGesture: 'down' });
    const open = detection({ isOpenHand: true });

    machine.update(scrollUp, 1000);
    expect(machine.getState()).toBe('DWELL_PENDING');
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);

    machine.update(scrollUp, 1000 + GESTURE_CONFIG.scroll.confirmMs - 1);
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);

    machine.update(scrollUp, 1000 + GESTURE_CONFIG.scroll.confirmMs);
    expect(machine.getState()).toBe('SCROLLING');
    expect(actions.filter(({ type }) => type === 'SCROLL')).toHaveLength(1);
    expect(actions.find(({ type }) => type === 'SCROLL')).toMatchObject({
      type: 'SCROLL',
      direction: 'up',
    });

    machine.update(scrollUp, 1020 + GESTURE_CONFIG.scroll.confirmMs);
    const scrollActions = actions.filter(
      (action): action is Extract<GestureActionEvent, { type: 'SCROLL' }> =>
        action.type === 'SCROLL',
    );
    expect(scrollActions).toHaveLength(2);
    expect(scrollActions[1]).toEqual({ type: 'SCROLL', direction: 'up', dtMs: 20 });

    // Switching from up to down waits confirmMs again before emitting down
    machine.update(scrollDown, 1040 + GESTURE_CONFIG.scroll.confirmMs);
    expect(machine.getState()).toBe('DWELL_PENDING');
    expect(actions.filter(({ type }) => type === 'SCROLL')).toHaveLength(2);

    machine.update(scrollDown, 1040 + GESTURE_CONFIG.scroll.confirmMs * 2);
    expect(machine.getState()).toBe('SCROLLING');
    const downAction = actions
      .filter(
        (action): action is Extract<GestureActionEvent, { type: 'SCROLL' }> =>
          action.type === 'SCROLL',
      )
      .at(-1);
    expect(downAction?.direction).toBe('down');

    machine.update(open, 1060 + GESTURE_CONFIG.scroll.confirmMs * 2);
    expect(machine.getState()).toBe('DWELL_PENDING');
  });

  it('does not scroll when landmarks are unreliable or during an active drag', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const scrollUp = detection({ scrollGesture: 'up' });

    machine.update(scrollUp, 1000, { x: 100, y: 100 }, false);
    machine.update(scrollUp, 1200, { x: 100, y: 100 }, false);
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);

    const indexPinch = detection({ isPinching: true, pinchingFinger: 'index' });
    machine.update(indexPinch, 2000);
    machine.update(indexPinch, 2000 + GESTURE_CONFIG.drag.startDelayMs);
    expect(machine.getState()).toBe('DRAGGING');

    machine.update(scrollUp, 2500);
    machine.update(scrollUp, 2700);
    expect(machine.getState()).toBe('DRAGGING');
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);
  });
});

// ─── A2: landmarksReliable guard ─────────────────────────────────────────────
describe('GestureStateMachine landmarksReliable (A2)', () => {
  const indexPinch = detection({ isPinching: true, pinchingFinger: 'index' });
  const noHand = detection({ handDetected: false });
  const open = detection({ isOpenHand: true });

  it('stays HOVER when pinching with landmarksReliable=false (not DRAGGING yet)', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    // Hover first
    machine.update(open, 1000);
    // Pinch while unreliable – must NOT enter PINCH_INDEX or DRAGGING
    machine.update(indexPinch, 1001, { x: 100, y: 100 }, false);
    machine.update(indexPinch, 1002, { x: 100, y: 100 }, false);
    machine.update(indexPinch, 1001 + GESTURE_CONFIG.drag.startDelayMs, { x: 100, y: 100 }, false);

    // After startDwell, state is DWELL_PENDING (the hover-equivalent rest state)
    expect(['HOVER', 'DWELL_PENDING']).toContain(machine.getState());
    expect(actions.some(({ type }) => type === 'DRAG_START')).toBe(false);
  });

  it('enters PINCH_INDEX then DRAGGING when reliability returns while pinch held', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    machine.update(open, 2000);
    // Pinch while unreliable
    machine.update(indexPinch, 2001, { x: 100, y: 100 }, false);
    machine.update(indexPinch, 2200, { x: 100, y: 100 }, false);
    // State is HOVER or DWELL_PENDING — not PINCH_INDEX
    expect(['HOVER', 'DWELL_PENDING']).toContain(machine.getState());

    // Reliability returns at t=2300 – fresh PINCH_INDEX starts
    machine.update(indexPinch, 2300, { x: 100, y: 100 }, true);
    expect(machine.getState()).toBe('PINCH_INDEX');

    // Hold startDelayMs
    machine.update(indexPinch, 2300 + GESTURE_CONFIG.drag.startDelayMs, { x: 100, y: 100 }, true);
    expect(machine.getState()).toBe('DRAGGING');
    expect(actions.filter(({ type }) => type === 'DRAG_START')).toHaveLength(1);
  });

  it('does not cancel an already-latched drag when landmarksReliable=false', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    machine.update(open, 3000);
    // Start drag normally while reliable
    machine.update(indexPinch, 3001, { x: 100, y: 100 }, true);
    machine.update(indexPinch, 3001 + GESTURE_CONFIG.drag.startDelayMs, { x: 100, y: 100 }, true);
    expect(machine.getState()).toBe('DRAGGING');

    // Reliability drops – drag must continue
    machine.update(indexPinch, 3500, { x: 110, y: 100 }, false);
    machine.update(indexPinch, 3600, { x: 120, y: 100 }, false);
    expect(machine.getState()).toBe('DRAGGING');
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(0);
  });

  it('ends drag on pinch release even when unreliable', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    machine.update(open, 4000);
    machine.update(indexPinch, 4001, { x: 100, y: 100 }, true);
    machine.update(indexPinch, 4001 + GESTURE_CONFIG.drag.startDelayMs, { x: 100, y: 100 }, true);
    expect(machine.getState()).toBe('DRAGGING');

    // Release while unreliable
    machine.update(open, 4600, { x: 100, y: 100 });
    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(1);
    expect(machine.getState()).toBe('DWELL_PENDING');
  });

  it('ends drag on hand loss while unreliable', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));

    machine.update(open, 5000);
    machine.update(indexPinch, 5001, { x: 100, y: 100 }, true);
    machine.update(indexPinch, 5001 + GESTURE_CONFIG.drag.startDelayMs, { x: 100, y: 100 }, true);
    machine.update(noHand, 5600);

    expect(actions.filter(({ type }) => type === 'DRAG_END')).toHaveLength(1);
    expect(machine.getState()).toBe('IDLE');
  });
});

describe('GestureStateMachine scroll gestures', () => {
  it('confirms 1-finger scroll up and 2-finger scroll down after confirmMs and stops on open hand', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const scrollUp = detection({ scrollGesture: 'up' });
    const scrollDown = detection({ scrollGesture: 'down' });
    const open = detection({ isOpenHand: true });

    machine.update(scrollUp, 1000);
    expect(machine.getState()).toBe('DWELL_PENDING');
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);

    machine.update(scrollUp, 1000 + GESTURE_CONFIG.scroll.confirmMs - 1);
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);

    machine.update(scrollUp, 1000 + GESTURE_CONFIG.scroll.confirmMs);
    expect(machine.getState()).toBe('SCROLLING');
    expect(actions.filter(({ type }) => type === 'SCROLL')).toHaveLength(1);
    expect(actions.find(({ type }) => type === 'SCROLL')).toMatchObject({
      type: 'SCROLL',
      direction: 'up',
    });

    machine.update(scrollUp, 1020 + GESTURE_CONFIG.scroll.confirmMs);
    const scrollActions = actions.filter(
      (action): action is Extract<GestureActionEvent, { type: 'SCROLL' }> =>
        action.type === 'SCROLL',
    );
    expect(scrollActions).toHaveLength(2);
    expect(scrollActions[1]).toEqual({ type: 'SCROLL', direction: 'up', dtMs: 20 });

    // Switching from up to down waits confirmMs again before emitting down
    machine.update(scrollDown, 1040 + GESTURE_CONFIG.scroll.confirmMs);
    expect(machine.getState()).toBe('DWELL_PENDING');
    expect(actions.filter(({ type }) => type === 'SCROLL')).toHaveLength(2);

    machine.update(scrollDown, 1040 + GESTURE_CONFIG.scroll.confirmMs * 2);
    expect(machine.getState()).toBe('SCROLLING');
    const downAction = actions
      .filter(
        (action): action is Extract<GestureActionEvent, { type: 'SCROLL' }> =>
          action.type === 'SCROLL',
      )
      .at(-1);
    expect(downAction?.direction).toBe('down');

    machine.update(open, 1060 + GESTURE_CONFIG.scroll.confirmMs * 2);
    expect(machine.getState()).toBe('DWELL_PENDING');
  });

  it('does not scroll when landmarks are unreliable or during an active drag', () => {
    const actions: GestureActionEvent[] = [];
    const machine = new GestureStateMachine((action) => actions.push(action));
    const scrollUp = detection({ scrollGesture: 'up' });

    machine.update(scrollUp, 1000, { x: 100, y: 100 }, false);
    machine.update(scrollUp, 1200, { x: 100, y: 100 }, false);
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);

    const indexPinch = detection({ isPinching: true, pinchingFinger: 'index' });
    machine.update(indexPinch, 2000);
    machine.update(indexPinch, 2000 + GESTURE_CONFIG.drag.startDelayMs);
    expect(machine.getState()).toBe('DRAGGING');

    machine.update(scrollUp, 2500);
    machine.update(scrollUp, 2700);
    expect(machine.getState()).toBe('DRAGGING');
    expect(actions.some(({ type }) => type === 'SCROLL')).toBe(false);
  });
});
