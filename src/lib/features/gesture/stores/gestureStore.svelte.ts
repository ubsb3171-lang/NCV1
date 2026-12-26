// gestureStore.svelte.ts
// Phase 3 Gesture Architecture – Store that connects Worker → Engine → StateMachine → Router → UI

import { detectPrimaryHandGestures } from '../engine/gestureEngine';
import { GestureStateMachine } from '../engine/gestureStateMachine';
import type { InteractionState } from '../engine/gestureStateMachine';
import { identifyHands, type HandSide } from '../engine/handSelection';
import { processGestureAction } from '../engine/inputRouter';
import { applyTargetAssist } from '../engine/targetAssist';
import { MagnetLogic } from '../engine/magnetLogic';
import {
  magnetRegistryInit,
  magnetRegistryDispose,
  magnetRegistryTargets,
} from '../utils/magnetRegistry';
import { OneEuroFilter } from '../utils/oneEuroFilter';
import { createHandLossGrace } from '../utils/handLossGrace';
import { findScrollableTargetAtPoint, scrollElementVertically } from '../utils/scrollableTarget';
import { isTrustedMousePointerMove } from '../utils/trackCursorMousePosition';
import {
  getActiveRegionMargins,
  isHandNearFrameEdge,
  isHandNearFrameEdgeHysteresis,
  mapToActiveRegion,
  marginsFromCalibrationCorners,
  saveActiveRegionMargins,
  type ActiveRegionCorner,
  type ActiveRegionMargins,
  type NormalizedPosition,
} from '../utils/activeRegion';
import { GESTURE_CONFIG, type GestureClickConfig } from '../config/gestureConfig';
import type { GestureActionEvent } from '../engine/gestureStateMachine';
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { DOCK_DRAG_END_EVENT } from '$lib/features/dock/utils/dockDragEvents';
import { dispatchSubmenuHoverTransition } from '$lib/utils/submenuDelay';

// ─── Reactive State (Svelte 5 Runes) ──────────────────────
let cursorX = $state(0);
let cursorY = $state(0);
let rawCursorX = 0; // internal: where the hand really is (before magnet)
let rawCursorY = 0;
let cursorSource = $state<'mouse' | 'gesture'>('mouse');
let lastGesturePos = $state({ x: 0, y: 0 });
let isDragging = $state(false);
let isClicking = $state(false);
let isHandDetected = $state(false);
let isCameraActive = $state(false);
let edgeGuardActive = $state(false);
let isMouseActive = $state(false); // true when mouse/keyboard used within last 1.5 s
let clickSettings = $state<GestureClickConfig>({ ...GESTURE_CONFIG.click });
let activeRegion = $state<ActiveRegionMargins>({ ...GESTURE_CONFIG.activeRegion });
let activeRegionCalibrationCorner = $state<ActiveRegionCorner | null>(null);
let activeRegionCalibrationMessage = $state('');
let debugHudEnabled = $state(false);
let magnetEnabled = $state<boolean>(GESTURE_CONFIG.magnet.enabled);
let magnetLockedEl = $state<HTMLElement | null>(null);
const _magnetLogic = new MagnetLogic();
let debugMetrics = $state({
  detectionFps: 0,
  captureToCursorMs: 0,
  handLostRate: 0,
  dragLagPx: 0,
});
let interactionState = $state<InteractionState>('IDLE');
let lastLandmarks = $state<NormalizedLandmark[][] | null>(null);
let mediaStream = $state<MediaStream | null>(null);

// ─── Click visual timer ──────────────────────────────────
let clickTimeout: ReturnType<typeof setTimeout> | null = null;

// ─── Mouse / keyboard activity timer ─────────────────────
const MOUSE_IDLE_MS = 1500; // ms without mouse/keyboard before gesture takes over
let mouseActivityTimer: ReturnType<typeof setTimeout> | null = null;
let mouseMovementDistance = 0;
let mouseMovementStartedAt: number | null = null;
let lastTrustedMousePosition: { x: number; y: number } | null = null;
let lastTrustedMoveEvent: {
  x: number;
  y: number;
  timeStamp: number;
  type: 'mouse' | 'pointer';
} | null = null;
let hasSeenHand = false;
let handWasLost = false;
let reacquisitionOffset = { x: 0, y: 0 };
let currentReacquisitionOffset = { x: 0, y: 0 };
let reacquisitionStartedAt: number | null = null;
let latestHandPosition: NormalizedPosition | null = null;
let lastUnpredictedCursorPosition: { x: number; y: number } | null = null;
let lastDetectionTimestamp: number | null = null;
let totalDetectionFrames = 0;
let lostHandFrames = 0;
let calibrationCorners: Partial<Record<ActiveRegionCorner, NormalizedPosition>> = {};
// Drag latch: once a drag starts, edgeGuardActive will not cancel it.
// The drag ends only on pinch release, hand loss timeout, or trusted mouse takeover.
let dragLatchActive = false;
// B2: track when edgeGuard became continuously active (for hint timer)
let edgeGuardActiveSince: number | null = null;
// B2: last-computed min-edge info for HUD
let minEdgeInfo = $state<{ dist: number; landmarkIdx: number; edge: string } | null>(null);
// B2: last raw landmarks snapshot for edgeGuardHintActive hand-size check
let lastRawLandmarks: NormalizedLandmark[] = [];
const CALIBRATION_CORNERS: ActiveRegionCorner[] = [
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
];

function resetMouseMovement() {
  mouseMovementDistance = 0;
  mouseMovementStartedAt = null;
  lastTrustedMousePosition = null;
  lastTrustedMoveEvent = null;
}

function onMouseOrKeyActivity(event: Event) {
  if (!event.isTrusted) return;
  isMouseActive = true;
  if (isDragging) forceEndDockDrag();
  if (mouseActivityTimer) clearTimeout(mouseActivityTimer);
  mouseActivityTimer = setTimeout(() => {
    isMouseActive = false;
  }, MOUSE_IDLE_MS);
  // Immediately reveal OS cursor when mouse/keyboard is active
  document.body.classList.remove('cursor-hidden');
}

function switchToMouse() {
  if (cursorSource !== 'gesture') return;
  cursorSource = 'mouse';
  resetMouseMovement();
  leaveGestureHover();
}

function onTrustedMouseAction(event: Event) {
  if (!event.isTrusted) return;
  onMouseOrKeyActivity(event);
  switchToMouse();
}

function onTrustedMouseMove(
  event: MouseEvent | PointerEvent,
  movementX?: number,
  movementY?: number,
) {
  if (!event.isTrusted) return;
  onMouseOrKeyActivity(event);
  if (cursorSource !== 'gesture') return;

  const now = performance.now();
  const type = event.type === 'pointermove' ? 'pointer' : 'mouse';
  if (
    lastTrustedMoveEvent &&
    lastTrustedMoveEvent.type !== type &&
    lastTrustedMoveEvent.x === event.clientX &&
    lastTrustedMoveEvent.y === event.clientY &&
    Math.abs(event.timeStamp - lastTrustedMoveEvent.timeStamp) < 20
  ) {
    return;
  }
  lastTrustedMoveEvent = {
    x: event.clientX,
    y: event.clientY,
    timeStamp: event.timeStamp,
    type,
  };

  if (
    mouseMovementStartedAt === null ||
    now - mouseMovementStartedAt > GESTURE_CONFIG.cursor.mouseTakeoverWindowMs
  ) {
    mouseMovementDistance = 0;
    mouseMovementStartedAt = now;
    lastTrustedMousePosition = null;
  }

  const dx =
    Number.isFinite(movementX) && movementX !== undefined
      ? movementX
      : lastTrustedMousePosition
        ? event.clientX - lastTrustedMousePosition.x
        : 0;
  const dy =
    Number.isFinite(movementY) && movementY !== undefined
      ? movementY
      : lastTrustedMousePosition
        ? event.clientY - lastTrustedMousePosition.y
        : 0;
  lastTrustedMousePosition = { x: event.clientX, y: event.clientY };
  mouseMovementDistance += Math.hypot(dx, dy);

  if (mouseMovementDistance >= GESTURE_CONFIG.cursor.mouseTakeoverDistancePx) {
    switchToMouse();
  }
}

function onPointerMove(event: PointerEvent) {
  if (!isTrustedMousePointerMove(event)) return;
  onTrustedMouseMove(event, event.movementX, event.movementY);
}

function onMouseMove(event: MouseEvent) {
  onTrustedMouseMove(event, event.movementX, event.movementY);
}

function initMouseTracking() {
  window.addEventListener('mousemove', onMouseMove, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
  window.addEventListener('keydown', onMouseOrKeyActivity, { passive: true });
  window.addEventListener('pointerdown', onTrustedMouseAction, { capture: true, passive: true });
  window.addEventListener('mousedown', onTrustedMouseAction, { capture: true, passive: true });
  window.addEventListener('auxclick', onTrustedMouseAction, { capture: true, passive: true });
  window.addEventListener('wheel', onTrustedMouseAction, { capture: true, passive: true });
  window.addEventListener('pointerup', onGesturePointerEnd);
  window.addEventListener('pointercancel', onGesturePointerEnd);
  window.addEventListener('mouseup', onGesturePointerEnd);
  window.addEventListener('blur', onGestureDragInterrupt);
  window.addEventListener('keydown', onGestureDragInterrupt);
}

function cleanupMouseTracking() {
  window.removeEventListener('mousemove', onMouseMove);
  window.removeEventListener('pointermove', onPointerMove, true);
  window.removeEventListener('keydown', onMouseOrKeyActivity);
  window.removeEventListener('pointerdown', onTrustedMouseAction, true);
  window.removeEventListener('mousedown', onTrustedMouseAction, true);
  window.removeEventListener('auxclick', onTrustedMouseAction, true);
  window.removeEventListener('wheel', onTrustedMouseAction, true);
  window.removeEventListener('pointerup', onGesturePointerEnd);
  window.removeEventListener('pointercancel', onGesturePointerEnd);
  window.removeEventListener('mouseup', onGesturePointerEnd);
  window.removeEventListener('blur', onGestureDragInterrupt);
  window.removeEventListener('keydown', onGestureDragInterrupt);
  if (mouseActivityTimer) {
    clearTimeout(mouseActivityTimer);
    mouseActivityTimer = null;
  }
  isMouseActive = false;
  resetMouseMovement();
}

// ─── Internal non-reactive variables ─────────────────────
let worker: Worker | null = null;
const stateMachines = new Map<HandSide, GestureStateMachine>();
type ProcessedHand = {
  detection: ReturnType<typeof detectPrimaryHandGestures>;
  landmarks: NormalizedLandmark[];
  screenPosition: { x: number; y: number };
};
let filterX: OneEuroFilter;
let filterY: OneEuroFilter;
let secondaryFilterX: OneEuroFilter;
let secondaryFilterY: OneEuroFilter;
let animationFrameId: number | null = null;
let videoFrameCallbackId: number | null = null;
let stream: MediaStream | null = null;
let videoElement: HTMLVideoElement | null = null;
let frameCanvas: HTMLCanvasElement | null = null;
let isProcessing = false;
const dragTargets = new Map<number, Element>();
const dragPositions = new Map<number, { x: number; y: number }>();
const actionCursorPositions = new Map<number, { x: number; y: number }>();
type CursorActionAnchor = {
  target: HTMLElement;
  relativeX: number;
  relativeY: number;
  fallback: { x: number; y: number };
};
const cursorActionAnchors = new Map<number, CursorActionAnchor>();
const dragPointerTypes = new Map<number, 'gesture' | 'gesture-resize' | 'gesture-grab'>();
const fistGrabTargets = new Map<
  number,
  {
    target: HTMLElement;
    previousWidth: string;
    previousHeight: string;
    cursorOffset: { x: number; y: number };
    ownerSide: HandSide;
    handoffSide: HandSide | null;
    handoffNeedsClose: boolean;
    handoffMissingSince: number | null;
    handoffOpenSince: number | null;
  }
>();
let pointerSide: HandSide | null = null;
let secondaryHandPosition: { x: number; y: number } | null = null;
let bimanualCandidateTarget: HTMLElement | null = null;
let bimanualResize: { target: HTMLElement; initialDistance: number; pointerId: number } | null =
  null;
let lastCursorX = 0;
let lastCursorY = 0;
let lastHoveredElement: Element | null = null;
let gestureWebTabOwnsInput = false;
let lastWebTabScrollAt = 0;
const gestureWebTabSpikeEnabled =
  typeof __NOVA_GESTURE_WEB_TAB_SPIKE__ !== 'undefined' && __NOVA_GESTURE_WEB_TAB_SPIKE__;

// ─── Initialize filters with config ──────────────────────
const smoothing = GESTURE_CONFIG.cursor.smoothing;
filterX = new OneEuroFilter(smoothing.minCutoff, smoothing.beta, smoothing.derivativeCutoff);
filterY = new OneEuroFilter(smoothing.minCutoff, smoothing.beta, smoothing.derivativeCutoff);
secondaryFilterX = new OneEuroFilter(
  smoothing.minCutoff,
  smoothing.beta,
  smoothing.derivativeCutoff,
);
secondaryFilterY = new OneEuroFilter(
  smoothing.minCutoff,
  smoothing.beta,
  smoothing.derivativeCutoff,
);

const handLossGrace = createHandLossGrace(
  () => forceEndDockDrag(),
  GESTURE_CONFIG.drag.handLossGraceMs,
);

// ─── Synthetic DOM Event Dispatch ────────────────────────
function pointerIdForSide(side: HandSide): number {
  return side === 'right' ? 1 : 2;
}

function refreshDraggingState() {
  isDragging = dragTargets.size > 0 || bimanualResize !== null;
  dragLatchActive = isDragging;
}

function createCursorActionAnchor(
  element: Element,
  x: number,
  y: number,
): CursorActionAnchor | null {
  const target =
    element.closest<HTMLElement>('[data-draggable]') ??
    (element instanceof HTMLElement ? element : element.parentElement);
  if (!target) return null;

  const rect = target.getBoundingClientRect();
  return {
    target,
    relativeX: rect.width > 0 ? Math.max(0, Math.min(1, (x - rect.left) / rect.width)) : 0.5,
    relativeY: rect.height > 0 ? Math.max(0, Math.min(1, (y - rect.top) / rect.height)) : 0.5,
    fallback: { x, y },
  };
}

function getCursorActionAnchorPosition(anchor: CursorActionAnchor) {
  const rect = anchor.target.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return anchor.fallback;
  return {
    x: rect.left + rect.width * anchor.relativeX,
    y: rect.top + rect.height * anchor.relativeY,
  };
}

function cursorActionAnchorForPointer(pointerId: number) {
  for (const grabPointerId of fistGrabTargets.keys()) {
    const grabAnchor = cursorActionAnchors.get(grabPointerId);
    if (grabAnchor) return grabAnchor;
  }
  return cursorActionAnchors.get(pointerId);
}

function scheduleCursorActionAnchorUpdate(pointerId: number) {
  const anchor = cursorActionAnchors.get(pointerId);
  if (!anchor) return;
  requestAnimationFrame(() => {
    if (cursorActionAnchors.get(pointerId) !== anchor) return;
    const position = getCursorActionAnchorPosition(anchor);
    cursorX = position.x;
    cursorY = position.y;
  });
}

function dispatchSyntheticEvents(
  type: 'down' | 'move' | 'up',
  x: number,
  y: number,
  pointerId: number,
  targetOverride?: Element | null,
  gesturePointerType: 'gesture' | 'gesture-resize' | 'gesture-grab' = 'gesture',
) {
  const isDown = type === 'down';
  const isUp = type === 'up';
  if (isDown) dragPointerTypes.set(pointerId, gesturePointerType);
  const pointerType = dragPointerTypes.get(pointerId) ?? gesturePointerType;
  const el = isDown
    ? (targetOverride ?? document.elementFromPoint(x, y))
    : dragTargets.get(pointerId) || document.elementFromPoint(x, y);
  if (isDown && el) {
    dragTargets.set(pointerId, el);
    actionCursorPositions.set(pointerId, { x, y });
    if (pointerSide && pointerId === pointerIdForSide(pointerSide)) {
      const anchor = createCursorActionAnchor(el, x, y);
      if (anchor) cursorActionAnchors.set(pointerId, anchor);
    }
  }
  if (isUp) dragTargets.delete(pointerId);
  if (!el) {
    if (isDown || isUp) {
      dragPointerTypes.delete(pointerId);
      dragPositions.delete(pointerId);
      actionCursorPositions.delete(pointerId);
      cursorActionAnchors.delete(pointerId);
    }
    refreshDraggingState();
    return;
  }
  dragPositions.set(pointerId, { x, y });

  const pointerEventType = isDown ? 'pointerdown' : isUp ? 'pointerup' : 'pointermove';
  const mouseType = isDown ? 'mousedown' : isUp ? 'mouseup' : 'mousemove';

  el.dispatchEvent(
    new PointerEvent(pointerEventType, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: isUp ? 0 : 1,
      pointerId,
      pointerType,
      isPrimary: pointerId === 1,
    }),
  );
  el.dispatchEvent(
    new MouseEvent(mouseType, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: isUp ? 0 : 1,
    }),
  );

  if (type === 'move') scheduleCursorActionAnchorUpdate(pointerId);

  if (isUp) {
    dragPositions.delete(pointerId);
    dragPointerTypes.delete(pointerId);
    actionCursorPositions.delete(pointerId);
    cursorActionAnchors.delete(pointerId);
  }
  refreshDraggingState();
}

function dispatchBimanualResize(phase: 'start' | 'move' | 'end', scale?: number) {
  if (!bimanualResize) return;
  bimanualResize.target.dispatchEvent(
    new CustomEvent('nova-gesture-resize', {
      bubbles: true,
      detail: { phase, scale },
    }),
  );
  if (phase === 'move') scheduleCursorActionAnchorUpdate(bimanualResize.pointerId);
}

function endBimanualResize() {
  if (!bimanualResize) return;
  const { pointerId } = bimanualResize;
  dispatchBimanualResize('end');
  actionCursorPositions.delete(pointerId);
  cursorActionAnchors.delete(pointerId);
  bimanualResize = null;
  refreshDraggingState();
}

function endPointerDrag(pointerId: number) {
  const position = dragPositions.get(pointerId);
  if (!dragTargets.has(pointerId)) return;
  dispatchSyntheticEvents('up', position?.x ?? cursorX, position?.y ?? cursorY, pointerId);
  if (dragTargets.size === 0 && !bimanualResize) {
    window.dispatchEvent(new Event(DOCK_DRAG_END_EVENT));
  }
}

function offsetElementTransform(target: HTMLElement, dx: number, dy: number) {
  const match = target.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)(.*)/);
  if (!match) return;
  target.style.transform = `translate3d(${parseFloat(match[1]) + dx}px, ${parseFloat(match[2]) + dy}px, 0)${match[3]}`;
}

function restoreFistGrabSize(grab: {
  target: HTMLElement;
  previousWidth: string;
  previousHeight: string;
}) {
  if (grab.previousWidth) grab.target.style.width = grab.previousWidth;
  else grab.target.style.removeProperty('width');
  if (grab.previousHeight) grab.target.style.height = grab.previousHeight;
  else grab.target.style.removeProperty('height');
}

function endFistGrab(pointerId: number) {
  const grab = fistGrabTargets.get(pointerId);
  if (!grab) return;

  restoreFistGrabSize(grab);
  endPointerDrag(pointerId);
  delete grab.target.dataset.fistGrabbed;
  fistGrabTargets.delete(pointerId);
}

function updateFistGrabHandoff(processedHands: ReadonlyMap<HandSide, ProcessedHand>, now: number) {
  for (const [pointerId, grab] of fistGrabTargets) {
    if (!grab.handoffSide) {
      const receivingSide = grab.ownerSide === 'right' ? 'left' : 'right';
      const receivingHand = processedHands.get(receivingSide);
      if (
        !receivingHand?.detection.isOpenHand ||
        receivingHand.detection.isFist ||
        receivingHand.detection.isPinching
      ) {
        continue;
      }
      grab.handoffSide = receivingSide;
      grab.handoffNeedsClose = true;
    }

    const receivingHand = processedHands.get(grab.handoffSide);
    if (!receivingHand) {
      grab.handoffMissingSince ??= now;
      if (now - grab.handoffMissingSince >= GESTURE_CONFIG.drag.handLossGraceMs) {
        const ownerMachine = stateMachines.get(grab.ownerSide);
        endFistGrab(pointerId);
        if (ownerMachine?.getState() === 'GRABBING') ownerMachine.reset();
      }
      continue;
    }

    grab.handoffMissingSince = null;
    dispatchSyntheticEvents(
      'move',
      receivingHand.screenPosition.x,
      receivingHand.screenPosition.y,
      pointerId,
    );

    if (grab.handoffNeedsClose) {
      if (receivingHand.detection.isFist) {
        grab.handoffNeedsClose = false;
        grab.handoffOpenSince = null;
      }
    } else if (receivingHand.detection.isOpenHand && !receivingHand.detection.isPinching) {
      grab.handoffOpenSince ??= now;
      if (now - grab.handoffOpenSince >= GESTURE_CONFIG.fist.releaseConfirmMs) {
        const ownerMachine = stateMachines.get(grab.ownerSide);
        endFistGrab(pointerId);
        if (ownerMachine?.getState() === 'GRABBING') ownerMachine.reset();
      }
    } else {
      grab.handoffOpenSince = null;
    }
  }
}

function forceEndDockDrag() {
  handLossGrace.cancel();
  for (const pointerId of Array.from(fistGrabTargets.keys())) endFistGrab(pointerId);
  const activePointerIds = Array.from(dragTargets.keys());
  for (const pointerId of activePointerIds) endPointerDrag(pointerId);
  endBimanualResize();
  for (const machine of stateMachines.values()) machine.reset();
  bimanualCandidateTarget = null;
  interactionState = 'IDLE';
  if (activePointerIds.length === 0) {
    window.dispatchEvent(new Event(DOCK_DRAG_END_EVENT));
  }
}

function onGestureWebTabRouting(event: Event) {
  const { active } = (event as CustomEvent<{ active: boolean }>).detail;
  gestureWebTabOwnsInput = active;
  lastWebTabScrollAt = 0;
  if (active) {
    forceEndDockDrag();
    leaveGestureHover();
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('nova-gesture-web-tab-routing', onGestureWebTabRouting);
}

type GestureWebTabAction = 'hover' | 'click' | 'scroll-up' | 'scroll-down';

function forwardGestureWebTabInput(action: GestureWebTabAction): boolean {
  if (
    !gestureWebTabSpikeEnabled ||
    !isHandDetected ||
    cursorSource !== 'gesture' ||
    isMouseActive
  ) {
    return false;
  }

  const event = new CustomEvent('nova-gesture-web-tab-input', {
    cancelable: true,
    detail: { x: cursorX, y: cursorY, action },
  });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function onGesturePointerEnd(event: PointerEvent | MouseEvent) {
  if (!isDragging || event.isTrusted) return;
  if (!('pointerId' in event) || !dragTargets.has(event.pointerId)) return;
  forceEndDockDrag();
}

function onGestureDragInterrupt(event: Event) {
  if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
  forceEndDockDrag();
}

// ─── Hover Event Dispatch ────────────────────────────────
function leaveGestureHover() {
  if (!lastHoveredElement) return;

  dispatchSubmenuHoverTransition(lastHoveredElement, null);
  lastHoveredElement.dispatchEvent(
    new MouseEvent('mouseleave', { bubbles: false, cancelable: true }),
  );
  lastHoveredElement.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true }));
  lastHoveredElement.dispatchEvent(
    new PointerEvent('pointerleave', {
      bubbles: false,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    }),
  );
  const hoverable = lastHoveredElement.closest('.gesture-hoverable, a');
  if (hoverable instanceof HTMLElement) {
    delete hoverable.dataset.gestureHover;
  }
  lastHoveredElement = null;
}

function clearGestureHover() {
  leaveGestureHover();
}

/**
 * Dispatches mousemove, mouseenter and mouseleave events so
 * that Svelte onmouseenter/onmouseleave handlers and submenu
 * callbacks all work exactly as they would with a real mouse.
 *
 * Also manages the [data-gesture-hover] attribute on elements
 * that have the .gesture-hoverable class, which allows CSS
 * to apply :hover-equivalent styles driven by the gesture cursor.
 */
function dispatchHoverEvents(x: number, y: number) {
  const el = document.elementFromPoint(x, y);

  // Always fire mousemove on the element under the cursor
  if (el) {
    el.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 0,
        buttons: 0,
      }),
    );
    el.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: -1,
        buttons: 0,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      }),
    );
  }

  // Fire mouseleave / mouseenter when crossing element boundaries
  if (el !== lastHoveredElement) {
    dispatchSubmenuHoverTransition(lastHoveredElement, el);

    if (lastHoveredElement) {
      lastHoveredElement.dispatchEvent(
        new MouseEvent('mouseleave', {
          bubbles: false,
          cancelable: true,
          clientX: x,
          clientY: y,
          relatedTarget: el,
        }),
      );
      lastHoveredElement.dispatchEvent(
        new MouseEvent('mouseout', {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          relatedTarget: el,
        }),
      );
      lastHoveredElement.dispatchEvent(
        new PointerEvent('pointerleave', {
          bubbles: false,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          relatedTarget: el,
        }),
      );

      // Remove gesture-hover attribute from previous hoverable ancestor
      const prevHoverable = lastHoveredElement.closest('.gesture-hoverable, a');
      if (prevHoverable instanceof HTMLElement) {
        delete prevHoverable.dataset.gestureHover;
      }
    }

    if (el) {
      el.dispatchEvent(
        new MouseEvent('mouseenter', {
          bubbles: false,
          cancelable: true,
          clientX: x,
          clientY: y,
          relatedTarget: lastHoveredElement,
        }),
      );
      el.dispatchEvent(
        new MouseEvent('mouseover', {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          relatedTarget: lastHoveredElement,
        }),
      );
      el.dispatchEvent(
        new PointerEvent('pointerenter', {
          bubbles: false,
          cancelable: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          relatedTarget: lastHoveredElement,
        }),
      );

      // Set gesture-hover attribute on new hoverable ancestor
      const newHoverable = el.closest('.gesture-hoverable, a');
      if (newHoverable instanceof HTMLElement) {
        newHoverable.dataset.gestureHover = 'true';
      }
    }
    lastHoveredElement = el;
  }
}

function draggableHitAtPoint(x: number, y: number): { target: HTMLElement; hit: Element } | null {
  const hit = document.elementFromPoint(x, y);
  if (!(hit instanceof HTMLElement)) return null;
  const target = hit.closest<HTMLElement>('[data-draggable]');
  if (!target) return null;
  if (target.hasAttribute('data-dock-drag-region')) {
    const rect = target.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
  }
  return { target, hit };
}

function resizeHandleAtPointer(): HTMLElement | null {
  const hit = document.elementFromPoint(cursorX, cursorY);
  if (!(hit instanceof HTMLElement)) return null;
  const handle = hit.closest<HTMLElement>('[data-resize-handle]');
  return handle?.closest('[data-gesture-resizable]') ? handle : null;
}

function findBimanualTarget(
  rightPosition: { x: number; y: number },
  leftPosition: { x: number; y: number },
): HTMLElement | null {
  const rightHit = draggableHitAtPoint(rightPosition.x, rightPosition.y);
  const leftHit = draggableHitAtPoint(leftPosition.x, leftPosition.y);
  if (!rightHit || !leftHit || rightHit.target !== leftHit.target) return null;
  return rightHit.target.hasAttribute('data-gesture-resizable') ? rightHit.target : null;
}

function beginSecondaryDrag(side: HandSide) {
  const pointerId = pointerIdForSide(side);
  const position = secondaryHandPosition;
  if (
    !position ||
    isMouseActive ||
    cursorSource !== 'gesture' ||
    gestureWebTabOwnsInput ||
    dragTargets.has(pointerId)
  ) {
    return;
  }

  const handHit = draggableHitAtPoint(position.x, position.y);
  const pointerHit = draggableHitAtPoint(cursorX, cursorY);
  const handHasSeparateTarget = handHit && pointerHit && handHit.target !== pointerHit.target;
  const target = handHasSeparateTarget ? handHit : (pointerHit ?? handHit);
  if (target) {
    const anchor = pointerHit && !handHasSeparateTarget ? { x: cursorX, y: cursorY } : position;
    dispatchSyntheticEvents('down', anchor.x, anchor.y, pointerId, target.hit);
  }
}

function beginFistGrab(side: HandSide) {
  const pointerId = pointerIdForSide(side);
  if (
    side !== pointerSide ||
    !isHandDetected ||
    isMouseActive ||
    cursorSource !== 'gesture' ||
    gestureWebTabOwnsInput ||
    dragTargets.has(pointerId)
  ) {
    return;
  }

  const hit = draggableHitAtPoint(cursorX, cursorY);
  if (!hit) return;
  if ([...fistGrabTargets.values()].some((grab) => grab.target === hit.target)) return;

  const previousWidth = hit.target.style.width;
  const previousHeight = hit.target.style.height;
  const originalRect = hit.target.getBoundingClientRect();
  const width = hit.target.offsetWidth || originalRect.width;
  const height = hit.target.offsetHeight || originalRect.height;
  const optOut = hit.hit.closest<HTMLElement>('[data-no-fist-shrink]');
  const shouldShrink =
    !hit.target.hasAttribute('data-no-fist-shrink') && !(optOut && hit.target.contains(optOut));
  if (shouldShrink) {
    hit.target.dataset.fistGrabbed = 'true';
    hit.target.style.width = `${Math.max(1, Math.round(width * 0.55))}px`;
    hit.target.style.height = `${Math.max(1, Math.round(height * 0.55))}px`;
    const shrunkenRect = hit.target.getBoundingClientRect();
    offsetElementTransform(
      hit.target,
      originalRect.left + originalRect.width / 2 - (shrunkenRect.left + shrunkenRect.width / 2),
      originalRect.top + originalRect.height / 2 - (shrunkenRect.top + shrunkenRect.height / 2),
    );
  }
  const rect = hit.target.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  fistGrabTargets.set(pointerId, {
    target: hit.target,
    previousWidth,
    previousHeight,
    cursorOffset: { x: centerX - cursorX, y: centerY - cursorY },
    ownerSide: side,
    handoffSide: null,
    handoffNeedsClose: false,
    handoffMissingSince: null,
    handoffOpenSince: null,
  });
  cursorX = centerX;
  cursorY = centerY;
  dispatchSyntheticEvents('down', cursorX, cursorY, pointerId, hit.hit, 'gesture-grab');

  if (!dragTargets.has(pointerId)) {
    restoreFistGrabSize({ target: hit.target, previousWidth, previousHeight });
    delete hit.target.dataset.fistGrabbed;
    fistGrabTargets.delete(pointerId);
  }
}

// ─── State Machine Callback ──────────────────────────────
function onGestureAction(action: GestureActionEvent, side: HandSide) {
  if (action.type === 'GRAB_START') {
    beginFistGrab(side);
    return;
  }

  if (action.type === 'GRAB_MOVE') return;

  if (action.type === 'GRAB_END') {
    const pointerId = pointerIdForSide(side);
    const grab = fistGrabTargets.get(pointerId);
    if (grab?.handoffSide) return;
    if (grab) endFistGrab(pointerId);
    return;
  }

  if (action.type === 'RESIZE_START') {
    if (isHandDetected && cursorSource === 'gesture' && !isMouseActive && !gestureWebTabOwnsInput) {
      const handle = resizeHandleAtPointer();
      if (handle) {
        dispatchSyntheticEvents(
          'down',
          cursorX,
          cursorY,
          pointerIdForSide(side),
          handle,
          'gesture-resize',
        );
      }
    }
    return;
  }

  if (action.type === 'RESIZE_MOVE') {
    const pointerId = pointerIdForSide(side);
    const position =
      side === pointerSide
        ? (actionCursorPositions.get(pointerId) ?? { x: cursorX, y: cursorY })
        : secondaryHandPosition;
    if (position && dragTargets.has(pointerId)) {
      dispatchSyntheticEvents('move', position.x, position.y, pointerId);
    }
    return;
  }

  if (action.type === 'RESIZE_END') {
    endPointerDrag(pointerIdForSide(side));
    return;
  }

  if (side === pointerSide) {
    onPointerGestureAction(action, side);
    return;
  }

  const pointerId = pointerIdForSide(side);
  if (action.type === 'CLICK') {
    if (
      isHandDetected &&
      cursorSource === 'gesture' &&
      !isMouseActive &&
      !edgeGuardActive &&
      Math.hypot(currentReacquisitionOffset.x, currentReacquisitionOffset.y) <=
        GESTURE_CONFIG.cursor.reacquisitionClickOffsetPx &&
      !forwardGestureWebTabInput('click')
    ) {
      performClick(cursorX, cursorY);
    }
    return;
  }

  if (action.type === 'DRAG_START') {
    if (!bimanualCandidateTarget) beginSecondaryDrag(side);
    return;
  }

  if (action.type === 'DRAG_MOVE') {
    if (bimanualCandidateTarget || bimanualResize) return;
    if (!dragTargets.has(pointerId)) beginSecondaryDrag(side);
    if (dragTargets.has(pointerId) && secondaryHandPosition) {
      dispatchSyntheticEvents('move', secondaryHandPosition.x, secondaryHandPosition.y, pointerId);
    }
    return;
  }

  if (action.type === 'DRAG_END') {
    endPointerDrag(pointerId);
  }
}

function onPointerGestureAction(action: GestureActionEvent, side: HandSide) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const pointerId = pointerIdForSide(side);
  const update = processGestureAction(action, w, h);
  let actionCursorPosition = actionCursorPositions.get(pointerId) ?? { x: cursorX, y: cursorY };

  if (update.cursorX !== undefined && update.cursorY !== undefined) {
    // When magnet is enabled skip targetAssist (they serve the same purpose).
    const targetAssisted =
      isDragging || magnetEnabled
        ? { x: update.cursorX, y: update.cursorY }
        : applyTargetAssist(update.cursorX, update.cursorY, GESTURE_CONFIG.targetAssist);
    const assisted = {
      x: Math.max(0, Math.min(w - 1, targetAssisted.x)),
      y: Math.max(0, Math.min(h - 1, targetAssisted.y)),
    };
    let mapped: { x: number; y: number } = assisted;
    let isReacquiring = false;
    const isGliding = reacquisitionStartedAt !== null;
    if (handWasLost) {
      reacquisitionOffset = {
        x: lastGesturePos.x - assisted.x,
        y: lastGesturePos.y - assisted.y,
      };
      reacquisitionStartedAt = performance.now();
      handWasLost = false;
      isReacquiring = true;
    }
    const elapsed =
      reacquisitionStartedAt === null ? Infinity : performance.now() - reacquisitionStartedAt;
    if (elapsed < GESTURE_CONFIG.cursor.reacquisitionMaxDurationMs) {
      const decay = Math.exp(-elapsed / GESTURE_CONFIG.cursor.reacquisitionDecayMs);
      currentReacquisitionOffset = {
        x: reacquisitionOffset.x * decay,
        y: reacquisitionOffset.y * decay,
      };
      mapped = {
        x: assisted.x + currentReacquisitionOffset.x,
        y: assisted.y + currentReacquisitionOffset.y,
      };
    } else {
      reacquisitionOffset = { x: 0, y: 0 };
      currentReacquisitionOffset = { x: 0, y: 0 };
      reacquisitionStartedAt = null;
    }
    const unpredicted = mapped;
    if (isDragging && GESTURE_CONFIG.drag.velocityLookaheadEnabled) {
      const previous = lastUnpredictedCursorPosition;
      if (previous) {
        const lookaheadX = mapped.x - previous.x;
        const lookaheadY = mapped.y - previous.y;
        const lookaheadDistance = Math.hypot(lookaheadX, lookaheadY);
        const scale =
          lookaheadDistance > GESTURE_CONFIG.drag.velocityLookaheadMaxPx
            ? GESTURE_CONFIG.drag.velocityLookaheadMaxPx / lookaheadDistance
            : 1;
        mapped = {
          x: mapped.x + lookaheadX * scale,
          y: mapped.y + lookaheadY * scale,
        };
      }
    }
    lastUnpredictedCursorPosition = unpredicted;
    const dx = mapped.x - lastCursorX;
    const dy = mapped.y - lastCursorY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (isDragging || isReacquiring || isGliding || dist >= GESTURE_CONFIG.cursor.deadzonePx) {
      // rawCursor = where the hand actually is (used for reacquisition, deadzone, edge guard)
      rawCursorX = mapped.x;
      rawCursorY = mapped.y;
      lastCursorX = mapped.x;
      lastCursorY = mapped.y;
      cursorSource = 'gesture';
      // ── Magnet ────────────────────────────────────────────
      const pointerScrolling = stateMachines.get(side)?.getState() === 'SCROLLING';
      const magnetFrozen =
        isDragging || isMouseActive || !isHandDetected || edgeGuardActive || pointerScrolling;
      const magnetResult = _magnetLogic.update(
        rawCursorX,
        rawCursorY,
        magnetRegistryTargets(),
        { ...GESTURE_CONFIG.magnet, enabled: magnetEnabled },
        magnetFrozen,
      );
      magnetLockedEl = magnetResult.lockedEl;
      const fistGrab = fistGrabTargets.get(pointerIdForSide(side));
      actionCursorPosition = {
        x: magnetResult.displayX + (fistGrab?.cursorOffset.x ?? 0),
        y: magnetResult.displayY + (fistGrab?.cursorOffset.y ?? 0),
      };
      actionCursorPositions.set(pointerId, actionCursorPosition);
      const cursorAnchor = cursorActionAnchorForPointer(pointerId);
      const anchoredCursor = cursorAnchor
        ? getCursorActionAnchorPosition(cursorAnchor)
        : actionCursorPosition;
      cursorX = anchoredCursor.x;
      cursorY = anchoredCursor.y;
      lastGesturePos = { x: rawCursorX, y: rawCursorY };
    }
    // Keep parent hover behavior only when the child web tab does not own input.
    const webTabOwnsInput = forwardGestureWebTabInput('hover');
    if (!webTabOwnsInput) dispatchHoverEvents(cursorX, cursorY);
  }
  if (
    update.triggerClick &&
    isHandDetected &&
    cursorSource === 'gesture' &&
    !isMouseActive &&
    !edgeGuardActive &&
    Math.hypot(currentReacquisitionOffset.x, currentReacquisitionOffset.y) <=
      GESTURE_CONFIG.cursor.reacquisitionClickOffsetPx
  ) {
    if (!forwardGestureWebTabInput('click')) performClick(cursorX, cursorY);
  }

  // Drag: dispatch real DOM events so UI elements can be dragged
  if (
    update.isDragging === true &&
    isHandDetected &&
    cursorSource === 'gesture' &&
    !isMouseActive &&
    !gestureWebTabOwnsInput &&
    !bimanualCandidateTarget
  ) {
    dispatchSyntheticEvents('down', cursorX, cursorY, pointerId);
    refreshDraggingState();
  }
  if (
    dragTargets.has(pointerId) &&
    !fistGrabTargets.get(pointerId)?.handoffSide &&
    !bimanualResize &&
    !bimanualCandidateTarget &&
    isHandDetected &&
    cursorSource === 'gesture' &&
    !isMouseActive &&
    !gestureWebTabOwnsInput &&
    (update.cursorX !== undefined || update.cursorY !== undefined)
  ) {
    dispatchSyntheticEvents('move', actionCursorPosition.x, actionCursorPosition.y, pointerId);
  }
  if (
    action.type === 'DRAG_MOVE' &&
    !fistGrabTargets.get(pointerId)?.handoffSide &&
    !dragTargets.has(pointerId) &&
    !bimanualCandidateTarget &&
    !bimanualResize &&
    isHandDetected &&
    cursorSource === 'gesture' &&
    !isMouseActive &&
    !gestureWebTabOwnsInput
  ) {
    dispatchSyntheticEvents('down', actionCursorPosition.x, actionCursorPosition.y, pointerId);
  }
  if (update.isDragging === false) {
    endPointerDrag(pointerId);
  }

  if (update.scrollDirection && update.scrollDtMs !== undefined) {
    if (
      isHandDetected &&
      cursorSource === 'gesture' &&
      !isMouseActive &&
      !edgeGuardActive &&
      !isDragging &&
      !bimanualCandidateTarget &&
      !bimanualResize
    ) {
      if (gestureWebTabOwnsInput) {
        if (cursorY >= 32) {
          const now = performance.now();
          if (now - lastWebTabScrollAt >= GESTURE_CONFIG.scroll.webTabIntervalMs) {
            lastWebTabScrollAt = now;
            forwardGestureWebTabInput(
              update.scrollDirection === 'up' ? 'scroll-up' : 'scroll-down',
            );
          }
        }
      } else {
        const scrollTarget =
          findScrollableTargetAtPoint(cursorX, cursorY) ??
          findScrollableTargetAtPoint(rawCursorX, rawCursorY);
        if (scrollTarget) {
          if (magnetLockedEl !== null) {
            _magnetLogic.reset();
            magnetLockedEl = null;
            cursorX = rawCursorX;
            cursorY = rawCursorY;
            actionCursorPositions.set(pointerId, { x: rawCursorX, y: rawCursorY });
          }
          const rawDelta = (update.scrollDtMs / 1000) * GESTURE_CONFIG.scroll.speedPxPerSec;
          const clampedDelta = Math.min(
            GESTURE_CONFIG.scroll.maxFrameDeltaPx,
            Math.max(0, rawDelta),
          );
          const deltaY = update.scrollDirection === 'up' ? -clampedDelta : clampedDelta;
          scrollElementVertically(scrollTarget, deltaY);
        }
      }
    }
    return;
  }
}

// ─── Click Dispatch ──────────────────────────────────────
function performClick(x: number, y: number) {
  const el = document.elementFromPoint(x, y);
  if (el) {
    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    });
    el.dispatchEvent(event);
  }
  // Trigger click visual state on cursor
  isClicking = true;
  if (clickTimeout) clearTimeout(clickTimeout);
  clickTimeout = setTimeout(() => {
    isClicking = false;
  }, 220);
}

// ─── Worker Setup ────────────────────────────────────────
function initWorker() {
  if (worker) return;
  worker = new Worker(new URL('../workers/gesture.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === 'init-completed') {
      console.log('Store: Worker init done, starting camera...');
      startCameraLoop();
    } else if (msg.type === 'results') {
      isProcessing = false;
      handleResults(msg.results, msg.timestamp);
      scheduleNextFrame();
    } else if (msg.type === 'error') {
      console.error('Worker error:', msg.message);
      isProcessing = false;
      scheduleNextFrame();
    } else if (msg.type === 'disposed') {
      console.log('Store: Worker disposed');
    }
  };
  worker.postMessage({ type: 'init' });
}

// ─── Camera Loop ────────────────────────────────────────
async function startCameraLoop() {
  if (!worker) return;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 60 },
        facingMode: 'user',
      },
    });
    videoElement = document.createElement('video');
    videoElement.srcObject = stream;
    videoElement.playsInline = true;
    await videoElement.play();

    mediaStream = stream;
    isCameraActive = true;
    scheduleNextFrame();
  } catch (err) {
    console.error('Camera access denied:', err);
  }
}

function scheduleNextFrame() {
  if (!videoElement || !worker || !isCameraActive || isProcessing) return;
  if (typeof videoElement.requestVideoFrameCallback === 'function') {
    videoFrameCallbackId = videoElement.requestVideoFrameCallback((timestamp) => {
      videoFrameCallbackId = null;
      processFrame(timestamp);
    });
    return;
  }
  animationFrameId = requestAnimationFrame((timestamp) => {
    animationFrameId = null;
    processFrame(timestamp);
  });
}

function processFrame(captureTimestamp = performance.now()) {
  if (!videoElement || !worker || isProcessing) return;
  if (videoElement.readyState < videoElement.HAVE_CURRENT_DATA) {
    scheduleNextFrame();
    return;
  }
  if (videoElement.videoWidth <= 0 || videoElement.videoHeight <= 0) {
    scheduleNextFrame();
    return;
  }

  isProcessing = true;

  frameCanvas ??= document.createElement('canvas');
  if (frameCanvas.width !== videoElement.videoWidth) {
    frameCanvas.width = videoElement.videoWidth;
  }
  if (frameCanvas.height !== videoElement.videoHeight) {
    frameCanvas.height = videoElement.videoHeight;
  }
  const context = frameCanvas.getContext('2d');
  if (!context) {
    isProcessing = false;
    console.error('Unable to mirror camera frame for gesture detection.');
    scheduleNextFrame();
    return;
  }
  context.save();
  context.translate(frameCanvas.width, 0);
  context.scale(-1, 1);
  context.drawImage(videoElement, 0, 0, frameCanvas.width, frameCanvas.height);
  context.restore();

  createImageBitmap(frameCanvas)
    .then((bitmap) => {
      worker?.postMessage(
        { type: 'process', data: { imageBitmap: bitmap, timestamp: captureTimestamp } },
        [bitmap],
      );
    })
    .catch((error: unknown) => {
      isProcessing = false;
      console.error('Unable to create mirrored camera frame for gesture detection:', error);
      scheduleNextFrame();
    });
}

// ─── B1: Min-edge distance helper ────────────────────────
const EDGE_GUARD_INDICES = [0, 5, 9, 4, 8, 12] as const;
function computeMinEdgeInfo(
  landmarks: NormalizedLandmark[],
): { dist: number; landmarkIdx: number; edge: string } | null {
  let minDist = Infinity;
  let minIdx = -1;
  let minEdge = '';
  for (const idx of EDGE_GUARD_INDICES) {
    const lm = landmarks[idx];
    if (!lm || !Number.isFinite(lm.x) || !Number.isFinite(lm.y)) continue;
    const edges: [number, string][] = [
      [lm.x, 'left'],
      [1 - lm.x, 'right'],
      [lm.y, 'top'],
      [1 - lm.y, 'bottom'],
    ];
    for (const [d, name] of edges) {
      if (d < minDist) {
        minDist = d;
        minIdx = idx;
        minEdge = name;
      }
    }
  }
  if (minIdx === -1) return null;
  return { dist: minDist, landmarkIdx: minIdx, edge: minEdge };
}

// ─── Pipeline: Landmarks → Gesture State ─────────────────
function handleResults(
  results: {
    landmarks: NormalizedLandmark[][];
    handedness?: Array<Array<{ categoryName?: string }>>;
    handednesses?: Array<Array<{ categoryName?: string }>>;
  },
  captureTimestamp?: number,
) {
  lastLandmarks = results.landmarks;
  const now = performance.now();
  const hands = identifyHands(
    results.landmarks,
    results.handedness ?? results.handednesses ?? [],
    true, // processFrame mirrors the input to match the camera preview.
  );
  pointerSide = hands.right ? 'right' : hands.left ? 'left' : null;
  const pointerLandmarks = pointerSide ? hands[pointerSide] : undefined;
  const noHandDetection = {
    handDetected: false,
    isOpenHand: false,
    isPinching: false,
    pinchingFinger: null,
    pinchDistances: null,
    isFist: false,
    isIndexFingerExtended: false,
    scrollGesture: null,
    handPosition: { x: 0, y: 0 },
  } as const;

  if (!pointerSide || !pointerLandmarks) {
    isHandDetected = false;
    secondaryHandPosition = null;
    filterX.reset();
    filterY.reset();
    secondaryFilterX.reset();
    secondaryFilterY.reset();
    if (hasSeenHand) {
      handWasLost = true;
      edgeGuardActive = false;
      edgeGuardActiveSince = null;
      minEdgeInfo = null;
    }
    if (isDragging) {
      handLossGrace.schedule();
    } else {
      handLossGrace.cancel();
      for (const machine of stateMachines.values()) machine.reset();
      bimanualCandidateTarget = null;
    }
    interactionState = 'IDLE';
    updateDebugMetrics(false, captureTimestamp ?? now, now);
    return;
  }

  isHandDetected = true;
  hasSeenHand = true;
  handLossGrace.cancel();

  const processedHands = new Map<HandSide, ProcessedHand>();

  for (const side of ['right', 'left'] as const) {
    const landmarks = hands[side];
    if (!landmarks) continue;
    const detection = detectPrimaryHandGestures([landmarks]);
    if (!detection.handDetected) continue;

    const activePosition = mapToActiveRegion(detection.handPosition, activeRegion);
    const xFilter = side === 'right' ? filterX : secondaryFilterX;
    const yFilter = side === 'right' ? filterY : secondaryFilterY;
    const filteredX = xFilter.filter(activePosition.x, now);
    const filteredY = yFilter.filter(activePosition.y, now);
    processedHands.set(side, {
      detection: { ...detection, handPosition: { x: filteredX, y: filteredY } },
      landmarks,
      screenPosition: {
        x: filteredX * window.innerWidth,
        y: filteredY * window.innerHeight,
      },
    });
  }

  const pointerHand = processedHands.get(pointerSide);
  if (!pointerHand) {
    isHandDetected = false;
    interactionState = 'IDLE';
    updateDebugMetrics(false, captureTimestamp ?? now, now);
    return;
  }

  const secondarySide = pointerSide === 'right' ? 'left' : 'right';
  const secondaryHand = processedHands.get(secondarySide);
  secondaryHandPosition = secondaryHand?.screenPosition ?? null;
  latestHandPosition = pointerHand.detection.handPosition;

  const rawEdge = isHandNearFrameEdgeHysteresis(
    edgeGuardActive,
    pointerHand.landmarks,
    GESTURE_CONFIG.cursor.edgeGuardEnterPct,
    GESTURE_CONFIG.cursor.edgeGuardLeavePct,
  );
  edgeGuardActive = dragLatchActive ? false : rawEdge;
  lastRawLandmarks = pointerHand.landmarks;
  minEdgeInfo = computeMinEdgeInfo(lastRawLandmarks);
  if (edgeGuardActive) {
    if (edgeGuardActiveSince === null) edgeGuardActiveSince = now;
  } else {
    edgeGuardActiveSince = null;
  }

  bimanualCandidateTarget =
    hands.right &&
    hands.left &&
    processedHands.get('right')?.detection.pinchingFinger === 'index' &&
    processedHands.get('left')?.detection.pinchingFinger === 'index' &&
    pointerSide === 'right' &&
    secondaryHand
      ? findBimanualTarget(pointerHand.screenPosition, secondaryHand.screenPosition)
      : null;

  for (const side of ['right', 'left'] as const) {
    let machine = stateMachines.get(side);
    const hand = processedHands.get(side);
    if (!machine && hand) {
      machine = new GestureStateMachine(
        (action) => onGestureAction(action, side),
        () => clickSettings,
      );
      stateMachines.set(side, machine);
    }
    if (!machine) continue;

    if (!hand) {
      if (hands[side] === undefined) {
        machine.update(noHandDetection, now);
        (side === 'right' ? filterX : secondaryFilterX).reset();
        (side === 'right' ? filterY : secondaryFilterY).reset();
      }
      continue;
    }

    const pointerPosition = pointerHand.screenPosition;
    const stableCursorPosition =
      magnetLockedEl !== null && side === pointerSide
        ? { x: cursorX, y: cursorY }
        : pointerPosition;
    machine.update(hand.detection, now, stableCursorPosition);
  }

  updateFistGrabHandoff(processedHands, now);

  const rightMachine = stateMachines.get('right');
  const leftMachine = stateMachines.get('left');
  if (bimanualResize) {
    if (
      rightMachine?.getState() !== 'DRAGGING' ||
      leftMachine?.getState() !== 'DRAGGING' ||
      !processedHands.has('right') ||
      !processedHands.has('left')
    ) {
      endBimanualResize();
      for (const machine of [rightMachine, leftMachine]) {
        if (machine?.getState() === 'DRAGGING') machine.reset();
      }
    } else {
      const rightPosition = processedHands.get('right')!.screenPosition;
      const leftPosition = processedHands.get('left')!.screenPosition;
      const distance = Math.hypot(
        rightPosition.x - leftPosition.x,
        rightPosition.y - leftPosition.y,
      );
      if (bimanualResize.initialDistance > 0) {
        dispatchBimanualResize('move', distance / bimanualResize.initialDistance);
      }
    }
  } else if (
    bimanualCandidateTarget &&
    rightMachine?.getState() === 'DRAGGING' &&
    leftMachine?.getState() === 'DRAGGING' &&
    secondaryHand
  ) {
    const rightPosition = processedHands.get('right')!.screenPosition;
    const leftPosition = secondaryHand.screenPosition;
    const initialDistance = Math.hypot(
      rightPosition.x - leftPosition.x,
      rightPosition.y - leftPosition.y,
    );
    if (initialDistance > 0) {
      const pointerId = pointerIdForSide('right');
      bimanualResize = { target: bimanualCandidateTarget, initialDistance, pointerId };
      const anchor = createCursorActionAnchor(bimanualCandidateTarget, cursorX, cursorY);
      if (anchor) cursorActionAnchors.set(pointerId, anchor);
      dispatchBimanualResize('start');
      refreshDraggingState();
    }
  }

  interactionState = stateMachines.get(pointerSide)?.getState() ?? 'IDLE';
  updateDebugMetrics(true, captureTimestamp ?? now, now);
}

function updateDebugMetrics(handDetected: boolean, captureTimestamp: number, now: number) {
  if (!debugHudEnabled) return;
  totalDetectionFrames += 1;
  if (!handDetected) lostHandFrames += 1;
  const detectionFps =
    lastDetectionTimestamp === null || now <= lastDetectionTimestamp
      ? debugMetrics.detectionFps
      : 1000 / (now - lastDetectionTimestamp);
  lastDetectionTimestamp = now;
  const rawCursor = latestHandPosition ? mapToActiveRegion(latestHandPosition, activeRegion) : null;
  debugMetrics = {
    detectionFps,
    captureToCursorMs: Math.max(0, now - captureTimestamp),
    handLostRate: (lostHandFrames / totalDetectionFrames) * 100,
    dragLagPx:
      isDragging && rawCursor
        ? Math.hypot(
            rawCursor.x * window.innerWidth - lastGesturePos.x,
            rawCursor.y * window.innerHeight - lastGesturePos.y,
          )
        : debugMetrics.dragLagPx,
  };
}

// ─── Public API: start / stop ────────────────────────────
export function startGesture() {
  if (worker) return;
  activeRegion = getActiveRegionMargins();
  debugHudEnabled = GESTURE_CONFIG.debug.hudEnabled;
  lastDetectionTimestamp = null;
  totalDetectionFrames = 0;
  lostHandFrames = 0;
  magnetRegistryInit();
  initMouseTracking();
  initWorker();
}

export function stopGesture() {
  cursorSource = 'mouse';
  hasSeenHand = false;
  handWasLost = false;
  reacquisitionOffset = { x: 0, y: 0 };
  currentReacquisitionOffset = { x: 0, y: 0 };
  reacquisitionStartedAt = null;
  lastUnpredictedCursorPosition = null;
  latestHandPosition = null;
  lastWebTabScrollAt = 0;
  edgeGuardActive = false;
  activeRegionCalibrationCorner = null;
  forceEndDockDrag();
  magnetLockedEl = null;
  _magnetLogic.reset();
  magnetRegistryDispose();
  if (worker) {
    worker.postMessage({ type: 'dispose' });
    worker.terminate();
    worker = null;
  }
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
  if (videoFrameCallbackId !== null && videoElement) {
    videoElement.cancelVideoFrameCallback(videoFrameCallbackId);
    videoFrameCallbackId = null;
  }
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  if (videoElement) {
    videoElement.pause();
    videoElement.srcObject = null;
    videoElement = null;
  }
  frameCanvas = null;
  for (const machine of stateMachines.values()) machine.reset();
  stateMachines.clear();
  mediaStream = null;
  handLossGrace.cancel();
  dragTargets.clear();
  dragPositions.clear();
  actionCursorPositions.clear();
  cursorActionAnchors.clear();
  dragPointerTypes.clear();
  fistGrabTargets.clear();
  pointerSide = null;
  secondaryHandPosition = null;
  bimanualCandidateTarget = null;
  bimanualResize = null;
  isProcessing = false;
  isCameraActive = false;
  isHandDetected = false;
  edgeGuardActive = false;
  isClicking = false;
  interactionState = 'IDLE';
  if (clickTimeout) {
    clearTimeout(clickTimeout);
    clickTimeout = null;
  }
  lastCursorX = 0;
  lastCursorY = 0;
  cursorX = 0;
  cursorY = 0;
  lastGesturePos = { x: 0, y: 0 };
  lastUnpredictedCursorPosition = null;
  filterX.reset();
  filterY.reset();
  secondaryFilterX.reset();
  secondaryFilterY.reset();
  isDragging = false;
  dragLatchActive = false;
  cleanupMouseTracking();
  // Remove cursor-hidden class so OS cursor returns
  document.body.classList.remove('cursor-hidden');
  leaveGestureHover();
}

function startActiveRegionCalibration() {
  calibrationCorners = {};
  activeRegionCalibrationCorner = CALIBRATION_CORNERS[0];
  activeRegionCalibrationMessage = 'Move your palm to the top-left, then capture each corner.';
}

function captureActiveRegionCalibrationCorner() {
  const corner = activeRegionCalibrationCorner;
  if (!corner) {
    activeRegionCalibrationMessage = 'Start calibration before capturing corners.';
    return;
  }
  if (!isHandDetected || !latestHandPosition) {
    activeRegionCalibrationMessage = 'Show your hand to the camera before capturing a corner.';
    return;
  }

  calibrationCorners[corner] = { ...latestHandPosition };
  const nextIndex = CALIBRATION_CORNERS.indexOf(corner) + 1;
  if (nextIndex < CALIBRATION_CORNERS.length) {
    activeRegionCalibrationCorner = CALIBRATION_CORNERS[nextIndex];
    activeRegionCalibrationMessage = `Move your palm to ${activeRegionCalibrationCorner}, then capture.`;
    return;
  }

  const margins = marginsFromCalibrationCorners(calibrationCorners);
  if (!margins) {
    calibrationCorners = {};
    activeRegionCalibrationCorner = CALIBRATION_CORNERS[0];
    activeRegionCalibrationMessage =
      'Calibration corners were invalid or too close together. Please try again.';
    return;
  }

  saveActiveRegionMargins(margins);
  activeRegion = margins;
  filterX.reset();
  filterY.reset();
  calibrationCorners = {};
  activeRegionCalibrationCorner = null;
  activeRegionCalibrationMessage = 'Camera boundaries calibrated and saved.';
}

function updateClickSettings(update: Partial<GestureClickConfig>) {
  const next = { ...clickSettings, ...update };
  const numericValues = [next.minHoldMs, next.cooldownMs];
  if (numericValues.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('Gesture click settings must be finite non-negative numbers.');
  }
  const positiveValues = [
    next.stabilityRadiusPx,
    next.stabilityWindowMs,
    next.maxClickSpeedPxPerSec,
  ];
  if (positiveValues.some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new RangeError(
      'Gesture click stability and speed settings must be finite positive numbers.',
    );
  }
  clickSettings = next;
}

// ─── Exported Store Object (Svelte 5 safe) ──────────────
export const gestureStore = {
  get cursorX() {
    return cursorX;
  },
  get cursorY() {
    return cursorY;
  },
  get cursorSource() {
    return cursorSource;
  },
  get lastGesturePos() {
    return lastGesturePos;
  },
  get isDragging() {
    return isDragging;
  },
  get isClicking() {
    return isClicking;
  },
  get isHandDetected() {
    return isHandDetected;
  },
  get isCameraActive() {
    return isCameraActive;
  },
  get edgeGuardActive() {
    return edgeGuardActive;
  },
  /** B2: minimum normalised distance from any guard landmark to any frame edge. */
  get minEdgeInfo() {
    return minEdgeInfo;
  },
  /** B2: true when edge guard has been continuously active > edgeGuardHintDelayMs and hand is large enough. */
  get edgeGuardHintActive(): boolean {
    if (!edgeGuardActive || edgeGuardActiveSince === null) return false;
    const heldMs = performance.now() - edgeGuardActiveSince;
    if (heldMs < GESTURE_CONFIG.cursor.edgeGuardHintDelayMs) return false;
    const lm = lastRawLandmarks;
    const wrist = lm[0];
    const mcp9 = lm[9];
    if (!wrist || !mcp9) return false;
    const handSize = Math.hypot(wrist.x - mcp9.x, wrist.y - mcp9.y);
    return handSize >= GESTURE_CONFIG.cursor.edgeGuardHintHandSizeThreshold;
  },
  get isMouseActive() {
    return isMouseActive;
  },
  get activeRegion() {
    return activeRegion;
  },
  get activeRegionCalibrationCorner() {
    return activeRegionCalibrationCorner;
  },
  get activeRegionCalibrationMessage() {
    return activeRegionCalibrationMessage;
  },
  get debugHudEnabled() {
    return debugHudEnabled;
  },
  get debugMetrics() {
    return debugMetrics;
  },
  get clickSettings() {
    return clickSettings;
  },
  get interactionState() {
    return interactionState;
  },
  get firstBlockingGuard(): string | null {
    if (interactionState !== 'DRAGGING' || isDragging) return null;
    if (!isHandDetected) return 'HAND_LOST';
    if (cursorSource !== 'gesture') return 'SOURCE';
    if (isMouseActive) return 'MOUSE';
    if (gestureWebTabOwnsInput) return 'WEBTAB';
    return 'unknown';
  },
  get magnetEnabled() {
    return magnetEnabled;
  },
  get isMagnetLocked() {
    return magnetLockedEl !== null;
  },
  get mediaStream() {
    return mediaStream;
  },
  get lastLandmarks() {
    return lastLandmarks;
  },
  startGesture,
  stopGesture,
  clearGestureHover,
  updateClickSettings,
  startActiveRegionCalibration,
  captureActiveRegionCalibrationCorner,
  toggleMagnetEnabled: () => {
    magnetEnabled = !magnetEnabled;
  },
};
