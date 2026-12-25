import { describe, expect, it } from 'vitest';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import { processGestureAction } from '../inputRouter';

describe('processGestureAction characterization', () => {
  it('rounds normalized cursor coordinates into viewport pixels', () => {
    expect(processGestureAction({ type: 'CURSOR_MOVE', x: 0.333, y: 0.667 }, 1000, 600)).toEqual({
      cursorX: 333,
      cursorY: 400,
    });
  });

  it('returns even sub-deadzone cursor movement', () => {
    const movementPx = GESTURE_CONFIG.cursor.deadzonePx - 1;
    const result = processGestureAction(
      { type: 'CURSOR_MOVE', x: movementPx / 1000, y: 0 },
      1000,
      1000,
    );

    // QUIRK: inputRouter does not enforce the configured deadzone; the gesture store filters cursor movement later.
    expect(result).toEqual({ cursorX: movementPx, cursorY: 0 });
  });

  it.each([{ type: 'CLICK' as const }, { type: 'DWELL_TRIGGER' as const }])(
    'maps $type to a click trigger',
    (action) => {
      expect(processGestureAction(action, 800, 600)).toEqual({ triggerClick: true });
    },
  );

  it('maps drag start and end to dragging state changes', () => {
    expect(processGestureAction({ type: 'DRAG_START' }, 800, 600)).toEqual({ isDragging: true });
    expect(processGestureAction({ type: 'DRAG_END' }, 800, 600)).toEqual({ isDragging: false });
  });

  it('converts normalized drag deltas to rounded pixel scroll deltas', () => {
    expect(processGestureAction({ type: 'DRAG_MOVE', dx: 0.125, dy: -0.25 }, 800, 600)).toEqual({
      scrollDelta: { dx: 100, dy: -150 },
    });
  });

  it('routes scroll actions with direction and elapsed frame time', () => {
    expect(processGestureAction({ type: 'SCROLL', direction: 'up', dtMs: 25 }, 800, 600)).toEqual({
      scrollDirection: 'up',
      scrollDtMs: 25,
    });
  });
});
