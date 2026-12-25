// gestureStateMachine.ts
// Phase 3 Gesture Architecture
// Semantic gesture states → semantic interaction actions.

import { GESTURE_CONFIG, type GestureClickConfig } from '../config/gestureConfig';
import type { GestureDetectionResult, ScrollGestureDirection } from './gestureEngine';
import { PinchState } from './pinchState';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type InteractionState =
  | 'IDLE'
  | 'HOVER'
  | 'DWELL_PENDING'
  | 'PINCH_INDEX'
  | 'PINCH_MIDDLE'
  | 'PINCH_RING'
  | 'DRAGGING'
  | 'RESIZING'
  | 'GRABBING'
  | 'SCROLLING'
  | 'COOLDOWN';

export type GestureActionEvent =
  | {
      type: 'CURSOR_MOVE';
      x: number;
      y: number;
    }
  | {
      type: 'CLICK';
    }
  | {
      type: 'DWELL_TRIGGER';
    }
  | {
      type: 'DRAG_START';
    }
  | {
      type: 'DRAG_MOVE';
      dx: number;
      dy: number;
    }
  | {
      type: 'DRAG_END';
    }
  | {
      type: 'RESIZE_START';
    }
  | {
      type: 'RESIZE_MOVE';
      dx: number;
      dy: number;
    }
  | {
      type: 'RESIZE_END';
    }
  | {
      type: 'GRAB_START';
    }
  | {
      type: 'GRAB_MOVE';
      dx: number;
      dy: number;
    }
  | {
      type: 'GRAB_END';
    }
  | {
      type: 'SCROLL';
      direction: ScrollGestureDirection;
      dtMs: number;
    };

type ActionCallback = (event: GestureActionEvent) => void;

type Position = {
  x: number;
  y: number;
};

type TimedPosition = {
  timestamp: number;
  position: Position;
};

// ---------------------------------------------------------------------------
// State Machine
// ---------------------------------------------------------------------------

export class GestureStateMachine {
  private state: InteractionState = 'IDLE';

  private dwellStartTime = 0;

  private dwellPosition: Position = {
    x: 0,
    y: 0,
  };

  private pinchStartTime = 0;

  private middlePinchStartTime: number | null = null;

  private middlePinchConsumed = false;

  private lastPosition: Position = {
    x: 0,
    y: 0,
  };

  private grabReleaseStartTime: number | null = null;

  private scrollCandidateDirection: ScrollGestureDirection | null = null;

  private scrollCandidateSince: number | null = null;

  private lastScrollTimestamp: number | null = null;

  private lastClickTime: number | null = null;

  private clickCursorHistory: TimedPosition[] = [];

  private onAction: ActionCallback;

  private pinchState = new PinchState();

  constructor(
    onAction: ActionCallback,
    private readonly getClickConfig: () => GestureClickConfig = () => GESTURE_CONFIG.click,
  ) {
    this.onAction = onAction;
  }

  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  /**
   * Feed one semantic gesture detection result into the state machine.
   *
   * timestamp must be monotonic, normally performance.now().
   *
   * landmarksReliable: when false (edge guard active) the machine will not
   * enter a new pinch state. Existing drag/resize gestures continue until
   * release or hand loss. When reliability is restored and the pinch is still
   * held, the normal transition path runs from scratch.
   */
  update(
    detection: GestureDetectionResult,
    timestamp: number,
    cursorPositionPx: Position = {
      x: detection.handPosition.x * 1000,
      y: detection.handPosition.y * 1000,
    },
    landmarksReliable = true,
  ): void {
    const now = timestamp;

    // ---------------------------------------------------------------
    // No hand
    // ---------------------------------------------------------------

    if (!detection.handDetected) {
      this.pinchState.reset();
      if (this.state === 'DRAGGING') {
        this.onAction({
          type: 'DRAG_END',
        });
      } else if (this.state === 'RESIZING') {
        this.onAction({ type: 'RESIZE_END' });
      } else if (this.state === 'GRABBING') {
        this.onAction({ type: 'GRAB_END' });
      }

      this.reset();
      return;
    }

    const position = detection.handPosition;
    this.addClickCursorSample(cursorPositionPx, now);
    const skipPinchForScrollPose =
      detection.scrollGesture === 'down' &&
      !detection.isPinching &&
      this.state !== 'PINCH_RING' &&
      this.state !== 'RESIZING';
    const pinchingFinger =
      detection.isFist || skipPinchForScrollPose
        ? null
        : detection.pinchDistances
          ? this.pinchState.update(
              detection.pinchDistances.index,
              detection.pinchDistances.middle,
              now,
              detection.pinchDistances.ring,
            )
          : detection.pinchingFinger;
    if (detection.isFist || skipPinchForScrollPose) this.pinchState.reset();
    const currentDetection = detection.pinchDistances
      ? { ...detection, isPinching: pinchingFinger !== null, pinchingFinger }
      : detection;
    const openHandRelease =
      detection.isOpenHand && !detection.isFist && !currentDetection.isPinching;

    // Cursor movement is independent from interaction state.
    this.onAction({
      type: 'CURSOR_MOVE',
      x: position.x,
      y: position.y,
    });

    if (this.state === 'GRABBING') {
      if (openHandRelease) {
        this.grabReleaseStartTime ??= now;
        if (now - this.grabReleaseStartTime >= GESTURE_CONFIG.fist.releaseConfirmMs) {
          this.grabReleaseStartTime = null;
          this.onAction({ type: 'GRAB_END' });
          this.transitionTo('HOVER');
          this.startDwell(position, now);
          return;
        }
      } else {
        this.grabReleaseStartTime = null;
      }

      const dx = position.x - this.lastPosition.x;
      const dy = position.y - this.lastPosition.y;
      this.lastPosition = { ...position };
      this.onAction({ type: 'GRAB_MOVE', dx, dy });
      return;
    }

    if (this.state === 'DRAGGING') {
      if (openHandRelease) {
        this.onAction({ type: 'DRAG_END' });
        this.transitionTo('HOVER');
        this.startDwell(position, now);
        return;
      }

      const dx = position.x - this.lastPosition.x;
      const dy = position.y - this.lastPosition.y;
      this.lastPosition = { ...position };
      this.onAction({ type: 'DRAG_MOVE', dx, dy });
      return;
    }

    if (this.state === 'RESIZING') {
      if (openHandRelease) {
        this.onAction({ type: 'RESIZE_END' });
        this.transitionTo('HOVER');
        this.startDwell(position, now);
        return;
      }

      const dx = position.x - this.lastPosition.x;
      const dy = position.y - this.lastPosition.y;
      this.lastPosition = { ...position };
      this.onAction({ type: 'RESIZE_MOVE', dx, dy });
      return;
    }

    if (detection.isFist) {
      this.clearScrollTracking();
      this.transitionTo('GRABBING');
      this.lastPosition = { ...position };
      this.onAction({ type: 'GRAB_START' });
      return;
    }

    // ---------------------------------------------------------------
    // Pinch
    // ---------------------------------------------------------------

    if (currentDetection.isPinching) {
      this.clearScrollTracking();
      this.handlePinch(currentDetection, now, landmarksReliable);
      return;
    }

    if (this.middlePinchStartTime !== null) {
      this.middlePinchStartTime = null;
      this.middlePinchConsumed = false;
    }

    if (this.state === 'COOLDOWN') {
      this.clearScrollTracking();
      if (this.isClickCooldownActive(now)) return;
      this.transitionTo('HOVER');
    }

    // ---------------------------------------------------------------
    // Non-pinch / open hand
    // ---------------------------------------------------------------

    this.handleNonPinching(currentDetection, now, landmarksReliable);
  }

  /**
   * Current state for debugging / UI diagnostics.
   */
  getState(): InteractionState {
    return this.state;
  }

  /**
   * Reset the interaction state.
   *
   * Use when:
   * - camera stops
   * - gesture system is disabled
   * - application resets gesture input
   */
  reset(): void {
    this.pinchState.reset();
    this.state = 'IDLE';

    this.dwellStartTime = 0;
    this.pinchStartTime = 0;
    this.middlePinchStartTime = null;
    this.middlePinchConsumed = false;
    this.grabReleaseStartTime = null;
    this.clearScrollTracking();
    this.clickCursorHistory = [];

    this.dwellPosition = {
      x: 0,
      y: 0,
    };

    this.lastPosition = {
      x: 0,
      y: 0,
    };
  }

  // -----------------------------------------------------------------------
  // Non-pinch handling
  // -----------------------------------------------------------------------

  private handleNonPinching(
    detection: GestureDetectionResult,
    now: number,
    landmarksReliable = true,
  ): void {
    const position = detection.handPosition;
    const scrollDirection =
      landmarksReliable && !detection.isOpenHand ? (detection.scrollGesture ?? null) : null;

    if (scrollDirection !== null) {
      if (this.scrollCandidateDirection !== scrollDirection) {
        this.scrollCandidateDirection = scrollDirection;
        this.scrollCandidateSince = now;
        this.lastScrollTimestamp = null;
        if (this.state !== 'HOVER' && this.state !== 'DWELL_PENDING') {
          this.transitionTo('HOVER');
          this.startDwell(position, now);
        }
        return;
      }

      const candidateSince = this.scrollCandidateSince ?? now;
      if (now - candidateSince < GESTURE_CONFIG.scroll.confirmMs) {
        if (this.state !== 'HOVER' && this.state !== 'DWELL_PENDING') {
          this.transitionTo('HOVER');
          this.startDwell(position, now);
        }
        return;
      }

      if (this.state !== 'SCROLLING') {
        this.transitionTo('SCROLLING');
      }

      const dtMs =
        this.lastScrollTimestamp === null
          ? Math.min(33, Math.max(16, now - candidateSince))
          : Math.max(0, now - this.lastScrollTimestamp);
      this.lastScrollTimestamp = now;
      this.onAction({
        type: 'SCROLL',
        direction: scrollDirection,
        dtMs,
      });
      return;
    }

    this.clearScrollTracking();

    switch (this.state) {
      case 'IDLE':
        this.transitionTo('HOVER');
        this.startDwell(position, now);
        return;

      case 'HOVER':
      case 'DWELL_PENDING':
        this.updateDwell(position, now);
        return;

      case 'PINCH_INDEX':
      case 'PINCH_MIDDLE':
      case 'PINCH_RING':
      case 'SCROLLING':
        /**
         * Index pinch released before drag threshold:
         * no click.
         *
         * Middle pinch clicks only after its hold and acceptance guards pass.
         */
        this.transitionTo('HOVER');
        this.startDwell(position, now);
        return;

      case 'RESIZING':
        this.onAction({ type: 'RESIZE_END' });
        this.transitionTo('HOVER');
        this.startDwell(position, now);
        return;

      case 'DRAGGING':
        this.onAction({
          type: 'DRAG_END',
        });

        this.transitionTo('HOVER');
        this.startDwell(position, now);
        return;

      case 'COOLDOWN':
        return;
    }
  }

  // -----------------------------------------------------------------------
  // Pinch handling
  // -----------------------------------------------------------------------

  private handlePinch(
    detection: GestureDetectionResult,
    now: number,
    landmarksReliable = true,
  ): void {
    const finger = detection.pinchingFinger;

    // ---------------------------------------------------------------
    // Middle pinch = click
    // ---------------------------------------------------------------

    if (finger === 'middle') {
      if (this.middlePinchStartTime === null) {
        this.middlePinchStartTime = now;
        this.middlePinchConsumed = false;
        this.transitionTo('PINCH_MIDDLE');
      }

      if (
        this.middlePinchConsumed ||
        now - this.middlePinchStartTime < this.getClickConfig().minHoldMs
      ) {
        return;
      }

      this.middlePinchConsumed = true;
      const clickConfig = this.getClickConfig();
      if (
        !clickConfig.enabled ||
        this.isClickCooldownActive(now) ||
        !this.isCursorStable(now, clickConfig)
      ) {
        return;
      }

      this.lastClickTime = now;
      this.transitionTo('COOLDOWN');
      this.onAction({ type: 'CLICK' });

      return;
    }

    if (finger === 'ring') {
      if (!landmarksReliable && this.state !== 'RESIZING') {
        this.transitionTo('HOVER');
        return;
      }

      if (this.state !== 'PINCH_RING' && this.state !== 'RESIZING') {
        this.transitionTo('PINCH_RING');
        this.pinchStartTime = now;
        this.lastPosition = { ...detection.handPosition };
        return;
      }

      if (this.state === 'PINCH_RING') {
        if (now - this.pinchStartTime >= GESTURE_CONFIG.drag.startDelayMs) {
          this.transitionTo('RESIZING');
          this.lastPosition = { ...detection.handPosition };
          this.onAction({ type: 'RESIZE_START' });
        }
        return;
      }

      if (this.state === 'RESIZING') {
        const current = detection.handPosition;
        const dx = current.x - this.lastPosition.x;
        const dy = current.y - this.lastPosition.y;
        this.lastPosition = { ...current };
        this.onAction({ type: 'RESIZE_MOVE', dx, dy });
      }
      return;
    }

    // ---------------------------------------------------------------
    // Index pinch = drag
    // ---------------------------------------------------------------

    if (finger === 'index') {
      // A2: while landmarks are unreliable (edge guard active), do not START
      // a new PINCH_INDEX. An already-latched drag (state === 'DRAGGING')
      // is unaffected and continues. When reliability is restored and the
      // pinch is still held, the normal path runs from scratch because
      // state !== 'PINCH_INDEX' && state !== 'DRAGGING' → fresh entry.
      if (!landmarksReliable && this.state !== 'DRAGGING') {
        // Stay in HOVER — do not transition to PINCH_INDEX.
        // Go back to HOVER (not DWELL_PENDING) so the state is unambiguous.
        // The hold timer restarts fresh when reliability returns.
        if (this.state === 'PINCH_INDEX') {
          this.transitionTo('HOVER');
        } else if (this.state !== 'HOVER') {
          this.transitionTo('HOVER');
        }
        return;
      }

      if (this.state !== 'PINCH_INDEX' && this.state !== 'DRAGGING') {
        this.transitionTo('PINCH_INDEX');

        this.pinchStartTime = now;

        this.lastPosition = {
          x: detection.handPosition.x,
          y: detection.handPosition.y,
        };

        return;
      }

      // -----------------------------------------------------------
      // Waiting for drag hold
      // -----------------------------------------------------------

      if (this.state === 'PINCH_INDEX') {
        const elapsed = now - this.pinchStartTime;

        if (elapsed >= GESTURE_CONFIG.drag.startDelayMs) {
          this.transitionTo('DRAGGING');

          this.lastPosition = {
            x: detection.handPosition.x,
            y: detection.handPosition.y,
          };

          this.onAction({
            type: 'DRAG_START',
          });
        }

        return;
      }

      // -----------------------------------------------------------
      // Active drag
      // -----------------------------------------------------------

      if (this.state === 'DRAGGING') {
        const current = detection.handPosition;

        const dx = current.x - this.lastPosition.x;

        const dy = current.y - this.lastPosition.y;

        this.lastPosition = {
          x: current.x,
          y: current.y,
        };

        this.onAction({
          type: 'DRAG_MOVE',
          dx,
          dy,
        });
      }

      return;
    }

    // ---------------------------------------------------------------
    // Unknown pinch
    // ---------------------------------------------------------------

    this.transitionTo('IDLE');
  }

  // -----------------------------------------------------------------------
  // Dwell
  // -----------------------------------------------------------------------

  private startDwell(position: Position, now: number): void {
    this.dwellStartTime = now;

    this.dwellPosition = {
      x: position.x,
      y: position.y,
    };

    this.transitionTo('DWELL_PENDING');
  }

  private updateDwell(position: Position, _now: number): void {
    const dx = position.x - this.dwellPosition.x;
    const dy = position.y - this.dwellPosition.y;

    /**
     * Gesture coordinates are normalized 0..1.
     *
     * Convert normalized distance to the shorter viewport
     * dimension instead of directly depending on window
     * globals.
     *
     * This keeps the state machine independent from the DOM.
     */
    const normalizedDistance = Math.sqrt(dx * dx + dy * dy);

    /**
     * The config threshold is expressed in pixels.
     *
     * Because this layer must remain UI-independent, the
     * normalized movement is converted using a conservative
     * normalized equivalent based on a 1000px reference space.
     */
    const referencePixels = 1000;
    const movedPx = normalizedDistance * referencePixels;

    if (movedPx > GESTURE_CONFIG.dwell.maxMovementPx) {
      this.startDwell(position, _now);
    }

    /**
     * Dwell-click is intentionally disabled.
     *
     * Hovering over a target for any duration should NOT
     * trigger a click. Only explicit pinch gestures fire
     * click actions. This prevents accidental activations
     * on buttons when the gesture cursor drifts over them.
     */
  }

  private addClickCursorSample(position: Position, timestamp: number): void {
    this.clickCursorHistory.push({ position, timestamp });
    const cutoff = timestamp - this.getClickConfig().stabilityWindowMs;
    while (this.clickCursorHistory.length > 1 && this.clickCursorHistory[1].timestamp <= cutoff) {
      this.clickCursorHistory.shift();
    }
  }

  private isCursorStable(now: number, config: GestureClickConfig): boolean {
    const first = this.clickCursorHistory[0];
    const last = this.clickCursorHistory[this.clickCursorHistory.length - 1];
    if (!first || !last || now - first.timestamp < config.stabilityWindowMs) return false;

    let maxDistance = 0;
    for (const sample of this.clickCursorHistory) {
      const dx = sample.position.x - first.position.x;
      const dy = sample.position.y - first.position.y;
      maxDistance = Math.max(maxDistance, Math.sqrt(dx * dx + dy * dy));
    }
    if (maxDistance >= config.stabilityRadiusPx) return false;

    const previous = this.clickCursorHistory[this.clickCursorHistory.length - 2];
    if (!previous) return false;
    const elapsedMs = last.timestamp - previous.timestamp;
    if (elapsedMs <= 0) return false;
    const dx = last.position.x - previous.position.x;
    const dy = last.position.y - previous.position.y;
    const speedPxPerSec = (Math.sqrt(dx * dx + dy * dy) / elapsedMs) * 1000;
    return speedPxPerSec < config.maxClickSpeedPxPerSec;
  }

  private isClickCooldownActive(now: number): boolean {
    return (
      this.lastClickTime !== null && now - this.lastClickTime < this.getClickConfig().cooldownMs
    );
  }

  private clearScrollTracking(): void {
    this.scrollCandidateDirection = null;
    this.scrollCandidateSince = null;
    this.lastScrollTimestamp = null;
  }

  // -----------------------------------------------------------------------
  // State transition
  // -----------------------------------------------------------------------

  private transitionTo(newState: InteractionState): void {
    this.state = newState;
  }
}
