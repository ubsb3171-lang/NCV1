// inputRouter.ts
// Translates semantic gesture actions into gesture store state updates.

import type { ScrollGestureDirection } from './gestureEngine';
import type { GestureActionEvent } from './gestureStateMachine';

export interface GestureStateUpdate {
  /** Updated cursor X position in screen pixels. */
  cursorX?: number;
  /** Updated cursor Y position in screen pixels. */
  cursorY?: number;
  /** If true, trigger a synthetic click at the current cursor position. */
  triggerClick?: boolean;
  /** Scroll delta in pixels (for drag gesture). */
  scrollDelta?: { dx: number; dy: number };
  /** Semantic scroll gesture direction ('up' = index raised, 'down' = index+middle raised). */
  scrollDirection?: ScrollGestureDirection;
  /** Elapsed time (ms) for this scroll tick. */
  scrollDtMs?: number;
  /** Whether a drag gesture is currently active. */
  isDragging?: boolean;
}

/**
 * Processes a semantic gesture action event and produces
 * state updates for the gesture store.
 *
 * @param action        The event emitted by the gesture state machine.
 * @param viewWidth     Current viewport width in pixels.
 * @param viewHeight    Current viewport height in pixels.
 * @returns             A partial state update to be applied by the store.
 */
export function processGestureAction(
  action: GestureActionEvent,
  viewWidth: number,
  viewHeight: number,
): GestureStateUpdate {
  switch (action.type) {
    case 'CURSOR_MOVE': {
      // Convert normalized coordinates (0–1) to pixel coordinates
      const x = Math.round(action.x * viewWidth);
      const y = Math.round(action.y * viewHeight);
      return { cursorX: x, cursorY: y };
    }

    case 'CLICK':
    case 'DWELL_TRIGGER': {
      // Both dwell and immediate pinch click result in a click action
      return { triggerClick: true };
    }

    case 'DRAG_START': {
      return { isDragging: true };
    }

    case 'DRAG_MOVE': {
      // Convert normalized delta to pixel delta
      const dx = Math.round(action.dx * viewWidth);
      const dy = Math.round(action.dy * viewHeight);
      return { scrollDelta: { dx, dy } };
    }

    case 'DRAG_END': {
      return { isDragging: false };
    }

    case 'SCROLL': {
      return { scrollDirection: action.direction, scrollDtMs: action.dtMs };
    }

    default:
      return {};
  }
}
