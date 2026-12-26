import { afterEach, describe, expect, it, vi } from 'vitest';
import { draggable } from '$lib/actions/draggable';
import { GESTURE_CONFIG } from '../../config/gestureConfig';
import { ACTIVE_REGION_STORAGE_KEY, DEFAULT_ACTIVE_REGION } from '../../utils/activeRegion';
import { magnetRegistryRefresh } from '../../utils/magnetRegistry';
import { gestureStore } from '../gestureStore.svelte';

const originalElementFromPoint = document.elementFromPoint;

function invokeTrustedPointerMove(
  listener: EventListenerOrEventListenerObject,
  x: number,
  y: number,
  movementX?: number,
  movementY?: number,
) {
  const event = {
    isTrusted: true,
    type: 'pointermove',
    pointerType: 'mouse',
    clientX: x,
    clientY: y,
  } as PointerEvent;
  if (movementX !== undefined) {
    Object.defineProperty(event, 'movementX', { value: movementX });
  }
  if (movementY !== undefined) {
    Object.defineProperty(event, 'movementY', { value: movementY });
  }
  if (typeof listener === 'function') {
    listener(event);
  } else {
    listener.handleEvent(event);
  }
}

class MockWorker {
  static instances: MockWorker[] = [];

  onmessage: ((event: MessageEvent) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor() {
    MockWorker.instances.push(this);
  }
}

describe('gesture store mouse activity tracking', () => {
  afterEach(() => {
    gestureStore.stopGesture();
    MockWorker.instances = [];
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (!originalElementFromPoint) {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });

  function startMockGesture() {
    if (typeof document.elementFromPoint !== 'function') {
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: () => null,
      });
    }
    vi.stubGlobal('Worker', MockWorker);
    gestureStore.startGesture();
    return MockWorker.instances[0];
  }

  function createHandLandmarks(palmX: number) {
    const wristX = palmX;
    const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    landmarks[0] = { x: wristX, y: 0.5, z: 0 };
    landmarks[4] = { x: wristX, y: 0.25, z: 0 };
    landmarks[8] = { x: wristX + 0.2, y: 0.25, z: 0 };
    landmarks[9] = { x: wristX, y: 0.4, z: 0 };
    landmarks[12] = { x: wristX, y: 0.4, z: 0 };
    return landmarks;
  }

  function createMiddlePinchLandmarks(palmX = 0.4) {
    const landmarks = createHandLandmarks(palmX);
    const wristX = landmarks[0].x;
    landmarks[4] = { x: wristX, y: 0.35, z: 0 };
    landmarks[8] = { x: wristX + 0.1, y: 0.35, z: 0 };
    landmarks[12] = { x: wristX, y: 0.35, z: 0 };
    return landmarks;
  }

  function createIndexPinchLandmarks(palmX = 0.4) {
    const landmarks = createHandLandmarks(palmX);
    const wristX = landmarks[0].x;
    landmarks[4] = { x: wristX, y: 0.35, z: 0 };
    landmarks[8] = { x: wristX, y: 0.35, z: 0 };
    landmarks[12] = { x: wristX + 0.1, y: 0.35, z: 0 };
    return landmarks;
  }

  function createRingPinchLandmarks(palmX = 0.4) {
    const landmarks = createHandLandmarks(palmX);
    const wristX = landmarks[0].x;
    landmarks[4] = { x: wristX, y: 0.35, z: 0 };
    landmarks[16] = { x: wristX, y: 0.35, z: 0 };
    return landmarks;
  }

  function createFistLandmarks(palmX = 0.4, palmY = 0.45) {
    const landmarks = createHandLandmarks(palmX);
    const wristX = landmarks[0].x;
    for (const index of [5, 9, 13, 17]) {
      landmarks[index] = { x: wristX, y: 0.4, z: 0 };
    }
    for (const index of [8, 12, 16, 20]) {
      landmarks[index] = { x: wristX, y: 0.45, z: 0 };
    }
    landmarks[4] = { x: wristX, y: 0.35, z: 0 };
    const verticalOffset = palmY - (landmarks[0].y + landmarks[9].y) / 2;
    for (const landmark of landmarks) landmark.y += verticalOffset;
    return landmarks;
  }

  function createOpenHandLandmarks(palmX = 0.4) {
    const landmarks = createHandLandmarks(palmX);
    const wristX = landmarks[0].x;
    for (const index of [5, 9, 13, 17]) {
      landmarks[index] = { x: wristX, y: 0.4, z: 0 };
    }
    for (const index of [8, 12, 16, 20]) {
      landmarks[index] = { x: wristX, y: 0.25, z: 0 };
    }
    landmarks[4] = { x: wristX, y: 0.65, z: 0 };
    return landmarks;
  }

  function createIndexPointingLandmarks(palmX = 0.4) {
    const landmarks = createHandLandmarks(palmX);
    const wristX = landmarks[0].x;
    for (const index of [5, 9, 13, 17]) {
      landmarks[index] = { x: wristX, y: 0.4, z: 0 };
    }
    for (const index of [8]) {
      landmarks[index] = { x: wristX, y: 0.2, z: 0 };
    }
    for (const index of [12, 16, 20]) {
      landmarks[index] = { x: wristX, y: 0.45, z: 0 };
    }
    landmarks[2] = { x: wristX, y: 0.4, z: 0 };
    landmarks[4] = { x: wristX, y: 0.45, z: 0 };
    return landmarks;
  }

  function createTwoFingerScrollLandmarks(palmX = 0.4) {
    const landmarks = createIndexPointingLandmarks(palmX);
    landmarks[12] = { x: landmarks[0].x, y: 0.2, z: 0 };
    return landmarks;
  }

  function sendLandmarks(
    worker: MockWorker,
    landmarks: Array<Array<{ x: number; y: number; z: number }>>,
  ) {
    worker.onmessage?.({
      data: { type: 'results', results: { landmarks } },
    } as MessageEvent);
  }

  function sendHandedLandmarks(
    worker: MockWorker,
    hands: Array<Array<{ x: number; y: number; z: number }>>,
    labels: string[],
  ) {
    worker.onmessage?.({
      data: {
        type: 'results',
        results: {
          landmarks: hands,
          handedness: labels.map((categoryName) => [{ categoryName }]),
        },
      },
    } as MessageEvent);
  }

  it('ignores untrusted mouse and pointer moves', () => {
    vi.stubGlobal('Worker', MockWorker);
    gestureStore.startGesture();

    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 240, clientY: 160 }));
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        clientX: 320,
        clientY: 200,
        pointerType: 'mouse',
      }),
    );

    expect(gestureStore.isMouseActive).toBe(false);
  });

  it('marks mouse activity on a trusted pointermove', () => {
    const addEventListener = vi.spyOn(window, 'addEventListener');
    vi.stubGlobal('Worker', MockWorker);
    gestureStore.startGesture();

    const listener = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(listener).toBeDefined();
    invokeTrustedPointerMove(listener!, 240, 160);

    expect(gestureStore.isMouseActive).toBe(true);
  });

  it('keeps gesture tracking active when both index fingertips touch', () => {
    const worker = startMockGesture();
    const now = vi.spyOn(performance, 'now');

    now.mockReturnValue(1000);
    sendLandmarks(worker, [createOpenHandLandmarks(0.35)]);
    const cursorBeforeTouch = { ...gestureStore.lastGesturePos };

    now.mockReturnValue(1100);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.48), createIndexPointingLandmarks(0.52)]);
    expect(gestureStore.interactionState).not.toBe('IDLE');
    expect(gestureStore.lastGesturePos).not.toEqual(cursorBeforeTouch);
    const cursorWhileTouching = { ...gestureStore.lastGesturePos };

    now.mockReturnValue(1150);
    sendLandmarks(worker, [createOpenHandLandmarks(0.3), createOpenHandLandmarks(0.7)]);
    expect(gestureStore.interactionState).not.toBe('IDLE');
    expect(gestureStore.lastGesturePos).not.toEqual(cursorWhileTouching);

    now.mockReturnValue(1200);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.48), createIndexPointingLandmarks(0.52)]);
    expect(gestureStore.interactionState).not.toBe('IDLE');

    now.mockReturnValue(1250);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.48), createIndexPointingLandmarks(0.52)]);
    expect(gestureStore.interactionState).not.toBe('IDLE');
  });

  it('keeps the last gesture position and source when the hand is lost', () => {
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    const lastGesturePos = gestureStore.lastGesturePos;

    sendLandmarks(worker, []);

    expect(gestureStore.isHandDetected).toBe(false);
    expect(gestureStore.cursorSource).toBe('gesture');
    expect(gestureStore.lastGesturePos).toEqual(lastGesturePos);
  });

  it('ignores untrusted moves and keeps gesture source through a 2px real mouse jitter', () => {
    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    const { x, y } = gestureStore.lastGesturePos;
    const listener = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(listener).toBeDefined();

    invokeTrustedPointerMove(listener!, 2400, 1700);
    invokeTrustedPointerMove(listener!, 2402, 1700, 2, 0);
    expect(gestureStore.cursorSource).toBe('gesture');

    const untrustedMove = {
      isTrusted: false,
      pointerType: 'mouse',
      clientX: x + 20,
      clientY: y,
    } as PointerEvent;
    if (typeof listener === 'function') listener(untrustedMove);
    else listener!.handleEvent(untrustedMove);

    expect(gestureStore.cursorSource).toBe('gesture');
  });

  it('switches to mouse after 6px of trusted movement at a distant physical location', () => {
    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    const { x, y } = gestureStore.lastGesturePos;
    const listener = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(listener).toBeDefined();

    invokeTrustedPointerMove(listener!, 2400, 1700);
    invokeTrustedPointerMove(listener!, 2406, 1700, 6, 0);

    expect(gestureStore.cursorSource).toBe('mouse');
  });

  it('uses the previous trusted coordinates when movement deltas are unavailable', () => {
    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    const listener = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(listener).toBeDefined();

    invokeTrustedPointerMove(listener!, 2400, 1700);
    invokeTrustedPointerMove(listener!, 2406, 1700);

    expect(gestureStore.cursorSource).toBe('mouse');
  });

  it('only accumulates movement within the configured takeover window', () => {
    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    const listener = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(listener).toBeDefined();
    const now = vi.spyOn(performance, 'now');

    now.mockReturnValue(0);
    invokeTrustedPointerMove(listener!, 2400, 1700, 2, 0);
    now.mockReturnValue(100);
    invokeTrustedPointerMove(listener!, 2402, 1700, 2, 0);
    now.mockReturnValue(251);
    invokeTrustedPointerMove(listener!, 2404, 1700, 2, 0);
    expect(gestureStore.cursorSource).toBe('gesture');

    now.mockReturnValue(260);
    invokeTrustedPointerMove(listener!, 2408, 1700, 4, 0);
    expect(gestureStore.cursorSource).toBe('mouse');
  });

  it('clears gesture hover when a trusted mouse move takes over', () => {
    const hoverable = document.createElement('div');
    hoverable.classList.add('gesture-hoverable');
    document.body.append(hoverable);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => hoverable,
    });

    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    const { x, y } = gestureStore.lastGesturePos;
    const listener = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(listener).toBeDefined();
    const mouseLeave = vi.fn();
    hoverable.addEventListener('mouseleave', mouseLeave);

    invokeTrustedPointerMove(listener!, 2400, 1700);
    invokeTrustedPointerMove(listener!, 2406, 1700, 6, 0);

    expect(mouseLeave).toHaveBeenCalledOnce();
    expect(hoverable.dataset.gestureHover).toBeUndefined();
    hoverable.remove();
  });

  it('resets cursor source to mouse when gesture input is turned off', () => {
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    expect(gestureStore.cursorSource).toBe('gesture');

    gestureStore.stopGesture();

    expect(gestureStore.cursorSource).toBe('mouse');
  });

  it('keeps the cursor at P1 while the hand is lost and glides toward P2 on reacquisition', () => {
    const worker = startMockGesture();
    const now = vi.spyOn(performance, 'now');

    now.mockReturnValue(0);
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    const p1 = gestureStore.lastGesturePos;
    expect(gestureStore.cursorSource).toBe('gesture');

    now.mockReturnValue(100);
    sendLandmarks(worker, []);
    expect(gestureStore.lastGesturePos).toEqual(p1);
    expect(gestureStore.cursorSource).toBe('gesture');

    now.mockReturnValue(200);
    sendLandmarks(worker, [createHandLandmarks(0.9)]);
    const reacquired = gestureStore.lastGesturePos;
    expect(reacquired).toEqual(p1);

    now.mockReturnValue(216);
    sendLandmarks(worker, [createHandLandmarks(0.9)]);
    const nextFrame = gestureStore.lastGesturePos;
    expect(nextFrame.x).toBeGreaterThan(p1.x);
    expect(Math.hypot(nextFrame.x - reacquired.x, nextFrame.y - reacquired.y)).toBeLessThan(100);

    now.mockReturnValue(720);
    sendLandmarks(worker, [createHandLandmarks(0.9)]);
    expect(gestureStore.lastGesturePos.x).toBeGreaterThan(nextFrame.x);
    expect(gestureStore.lastGesturePos.x).toBeGreaterThan(window.innerWidth * 0.85);
  });

  it('maps mirrored camera labels and lets the left hand click the right-hand cursor', () => {
    const button = document.createElement('button');
    const click = vi.fn();
    button.addEventListener('click', click);
    document.body.append(button);
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');
      const rightHand = createHandLandmarks(0.35);
      const leftHand = createMiddlePinchLandmarks(0.8);

      for (let timestamp = 0; timestamp <= 200; timestamp += 20) {
        now.mockReturnValue(timestamp);
        // The mirrored input makes MediaPipe handedness labels direct.
        sendHandedLandmarks(worker, [leftHand, rightHand], ['Left', 'Right']);
      }

      expect(gestureStore.cursorSource).toBe('gesture');
      expect(gestureStore.lastGesturePos.x).toBeLessThan(window.innerWidth * 0.6);
      expect(click).toHaveBeenCalledOnce();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      button.remove();
    }
  });

  it('drags two different elements independently with both hands', () => {
    const first = document.createElement('div');
    const second = document.createElement('div');
    first.dataset.draggable = '';
    second.dataset.draggable = '';
    first.style.transform = 'translate3d(0px, 100px, 0)';
    second.style.transform = 'translate3d(100px, 100px, 0)';
    document.body.append(first, second);

    const firstDown = vi.fn();
    const secondDown = vi.fn();
    first.addEventListener('pointerdown', firstDown);
    second.addEventListener('pointerdown', secondDown);
    const firstAction = draggable(first, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });
    const secondAction = draggable(second, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number) => (x < window.innerWidth / 2 ? first : second),
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');

      now.mockReturnValue(0);
      sendHandedLandmarks(
        worker,
        [createIndexPinchLandmarks(0.75), createIndexPinchLandmarks(0.25)],
        ['Left', 'Right'],
      );
      now.mockReturnValue(350);
      sendHandedLandmarks(
        worker,
        [createIndexPinchLandmarks(0.75), createIndexPinchLandmarks(0.25)],
        ['Left', 'Right'],
      );

      expect(firstDown).toHaveBeenCalledOnce();
      expect(secondDown).toHaveBeenCalledOnce();
      expect((firstDown.mock.calls[0][0] as PointerEvent).pointerId).toBe(1);
      expect((secondDown.mock.calls[0][0] as PointerEvent).pointerId).toBe(2);

      now.mockReturnValue(400);
      sendHandedLandmarks(
        worker,
        [createIndexPinchLandmarks(0.65), createIndexPinchLandmarks(0.35)],
        ['Left', 'Right'],
      );
      expect(Number(first.style.transform.match(/translate3d\(([-\d.]+)px/)?.[1])).toBeGreaterThan(
        0,
      );
      expect(Number(second.style.transform.match(/translate3d\(([-\d.]+)px/)?.[1])).toBeLessThan(
        100,
      );
    } finally {
      firstAction.destroy();
      secondAction.destroy();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      first.remove();
      second.remove();
    }
  });

  it('hands a right-hovered draggable card over to the left hand', () => {
    const card = document.createElement('div');
    card.dataset.draggable = '';
    card.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.append(card);
    const action = draggable(card, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => card,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');
      const rightHand = createHandLandmarks(0.35);

      now.mockReturnValue(0);
      sendHandedLandmarks(worker, [createIndexPinchLandmarks(0.65), rightHand], ['Right', 'Left']);
      now.mockReturnValue(350);
      sendHandedLandmarks(worker, [createIndexPinchLandmarks(0.65), rightHand], ['Right', 'Left']);
      now.mockReturnValue(400);
      sendHandedLandmarks(worker, [createIndexPinchLandmarks(0.75), rightHand], ['Right', 'Left']);

      const x = Number(card.style.transform.match(/translate3d\(([-\d.]+)px/)?.[1]);
      expect(x).toBeGreaterThan(0);
    } finally {
      action.destroy();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      card.remove();
    }
  });

  it('keeps the drag cursor at the same relative spot on the moving element', () => {
    const card = document.createElement('div');
    card.dataset.draggable = '';
    card.style.transform = 'translate3d(0px, 0px, 0)';
    const button = document.createElement('button');
    card.append(button);
    vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => {
      const transform = card.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
      return new DOMRect(
        transform ? parseFloat(transform[1]) : 0,
        transform ? parseFloat(transform[2]) : 0,
        window.innerWidth,
        window.innerHeight,
      );
    });
    document.body.append(card);
    const pointerDown = vi.fn();
    button.addEventListener('pointerdown', pointerDown);
    const action = draggable(card, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');

      now.mockReturnValue(1000);
      sendLandmarks(worker, [createIndexPinchLandmarks(0.4)]);
      now.mockReturnValue(1350);
      sendLandmarks(worker, [createIndexPinchLandmarks(0.4)]);
      expect(pointerDown).toHaveBeenCalledOnce();

      const downEvent = pointerDown.mock.calls[0][0] as PointerEvent;
      const initialRect = card.getBoundingClientRect();
      const relativeX = (downEvent.clientX - initialRect.left) / initialRect.width;
      const relativeY = (downEvent.clientY - initialRect.top) / initialRect.height;

      now.mockReturnValue(1400);
      sendLandmarks(worker, [createIndexPinchLandmarks(0.5)]);

      const rect = card.getBoundingClientRect();
      expect(Number(card.style.transform.match(/translate3d\(([-\d.]+)px/)?.[1])).toBeGreaterThan(
        0,
      );
      expect(gestureStore.cursorX).toBeCloseTo(rect.left + rect.width * relativeX);
      expect(gestureStore.cursorY).toBeCloseTo(rect.top + rect.height * relativeY);
    } finally {
      action.destroy();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      card.remove();
    }
  });

  it('resizes only when both hands drag the same resizable card', () => {
    const card = document.createElement('div');
    card.dataset.draggable = '';
    card.dataset.gestureResizable = '';
    document.body.append(card);
    const phases: Array<{ phase: string; scale?: number }> = [];
    card.addEventListener('nova-gesture-resize', (event) => {
      phases.push((event as CustomEvent<{ phase: string; scale?: number }>).detail);
    });

    const pointerDown = vi.fn();
    card.addEventListener('pointerdown', pointerDown);

    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => card,
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');
      const handsAtCenter = [createIndexPinchLandmarks(0.65), createIndexPinchLandmarks(0.35)];

      now.mockReturnValue(0);
      sendHandedLandmarks(worker, handsAtCenter, ['Right', 'Left']);
      now.mockReturnValue(350);
      sendHandedLandmarks(worker, handsAtCenter, ['Right', 'Left']);

      expect(phases.map(({ phase }) => phase)).toContain('start');
      expect(pointerDown).not.toHaveBeenCalled();
      const cursorAnchor = { x: gestureStore.cursorX, y: gestureStore.cursorY };

      now.mockReturnValue(400);
      sendHandedLandmarks(
        worker,
        [createIndexPinchLandmarks(0.75), createIndexPinchLandmarks(0.25)],
        ['Right', 'Left'],
      );
      expect(phases.some(({ phase, scale }) => phase === 'move' && (scale ?? 0) > 1)).toBe(true);
      expect(gestureStore.cursorX).toBe(cursorAnchor.x);
      expect(gestureStore.cursorY).toBe(cursorAnchor.y);

      now.mockReturnValue(420);
      sendHandedLandmarks(worker, [createIndexPinchLandmarks(0.25)], ['Left']);
      expect(phases.map(({ phase }) => phase)).toContain('end');
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      card.remove();
    }
  });

  it('starts resize from a ring pinch and keeps the cursor fixed until the hand opens', () => {
    const windowElement = document.createElement('div');
    windowElement.dataset.gestureResizable = '';
    const handle = document.createElement('button');
    handle.dataset.resizeHandle = 'e';
    windowElement.append(handle);
    document.body.append(windowElement);

    const pointerDown = vi.fn();
    const pointerMove = vi.fn();
    const pointerUp = vi.fn();
    handle.addEventListener('pointerdown', pointerDown);
    handle.addEventListener('pointermove', pointerMove);
    handle.addEventListener('pointerup', pointerUp);

    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number, y: number) => (Number.isFinite(x) && Number.isFinite(y) ? handle : null),
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');

      now.mockReturnValue(1000);
      sendLandmarks(worker, [createRingPinchLandmarks()]);
      now.mockReturnValue(1350);
      sendLandmarks(worker, [createRingPinchLandmarks()]);

      expect(pointerDown).toHaveBeenCalledOnce();
      expect((pointerDown.mock.calls[0][0] as PointerEvent).pointerType).toBe('gesture-resize');
      const cursorAnchor = { x: gestureStore.cursorX, y: gestureStore.cursorY };

      now.mockReturnValue(1400);
      sendLandmarks(worker, [createRingPinchLandmarks(0.45)]);
      expect(pointerMove).toHaveBeenCalled();
      expect(gestureStore.cursorX).toBe(cursorAnchor.x);
      expect(gestureStore.cursorY).toBe(cursorAnchor.y);

      now.mockReturnValue(1410);
      sendLandmarks(worker, [createOpenHandLandmarks(0.4)]);
      now.mockReturnValue(1460);
      sendLandmarks(worker, [createOpenHandLandmarks(0.4)]);
      expect(pointerUp).toHaveBeenCalledOnce();
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      windowElement.remove();
    }
  });

  it('shrinks a draggable element during a fist grab and restores its size on open hand', () => {
    const card = document.createElement('div');
    card.dataset.draggable = '';
    card.style.transform = 'translate3d(0px, 100px, 0)';
    card.style.width = '200px';
    card.style.height = '100px';
    vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => {
      const transform = card.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
      const x = transform ? parseFloat(transform[1]) : 0;
      const y = transform ? parseFloat(transform[2]) : 0;
      const width = Number.parseFloat(card.style.width);
      const height = Number.parseFloat(card.style.height);
      return new DOMRect(100 + x, 100 + y, width, height);
    });
    const button = document.createElement('button');
    card.append(button);
    document.body.append(card);

    const pointerDown = vi.fn();
    const pointerMove = vi.fn();
    const pointerUp = vi.fn();
    button.addEventListener('pointerdown', pointerDown);
    button.addEventListener('pointermove', pointerMove);
    button.addEventListener('pointerup', pointerUp);

    const action = draggable(card, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');

      now.mockReturnValue(1000);
      sendLandmarks(worker, [createFistLandmarks()]);
      expect(pointerDown).toHaveBeenCalledOnce();
      const downEvent = pointerDown.mock.calls[0][0] as PointerEvent;
      expect(downEvent.pointerType).toBe('gesture-grab');
      expect(downEvent.clientX).toBe(200);
      expect(downEvent.clientY).toBe(250);
      expect(gestureStore.cursorX).toBe(200);
      expect(gestureStore.cursorY).toBe(250);
      expect(card.style.width).toBe('110px');
      expect(card.style.height).toBe('55px');
      expect(card.getBoundingClientRect().width).toBe(110);
      expect(card.getBoundingClientRect().height).toBe(55);

      now.mockReturnValue(1050);
      sendLandmarks(worker, [createFistLandmarks(0.6)]);
      expect(pointerMove).toHaveBeenCalled();
      const moveEvent = pointerMove.mock.calls[
        pointerMove.mock.calls.length - 1
      ][0] as PointerEvent;
      const rect = card.getBoundingClientRect();
      expect(gestureStore.cursorX).toBeCloseTo(rect.left + rect.width / 2);
      expect(gestureStore.cursorY).toBeCloseTo(rect.top + rect.height / 2);
      expect(moveEvent.clientX).toBeCloseTo(rect.left + rect.width / 2);
      expect(moveEvent.clientY).toBeCloseTo(rect.top + rect.height / 2);

      now.mockReturnValue(1100);
      sendLandmarks(worker, [createOpenHandLandmarks(0.6)]);
      expect(pointerUp).not.toHaveBeenCalled();
      expect(card.style.width).toBe('110px');
      expect(card.style.height).toBe('55px');

      now.mockReturnValue(1150);
      sendLandmarks(worker, [createFistLandmarks(0.6)]);
      expect(card.style.width).toBe('110px');

      now.mockReturnValue(1200);
      sendLandmarks(worker, [createOpenHandLandmarks(0.6)]);
      now.mockReturnValue(1200 + GESTURE_CONFIG.fist.releaseConfirmMs - 1);
      sendLandmarks(worker, [createOpenHandLandmarks(0.6)]);
      expect(pointerUp).not.toHaveBeenCalled();
      now.mockReturnValue(1200 + GESTURE_CONFIG.fist.releaseConfirmMs);
      sendLandmarks(worker, [createOpenHandLandmarks(0.6)]);
      expect(pointerUp).toHaveBeenCalledOnce();
      expect(card.style.width).toBe('200px');
      expect(card.style.height).toBe('100px');
      expect(card.style.transform).not.toBe('translate3d(0px, 100px, 0)');

      now.mockReturnValue(1400);
      sendLandmarks(worker, [createFistLandmarks(0.6)]);
      expect(card.style.width).toBe('110px');
      gestureStore.stopGesture();
      expect(pointerUp).toHaveBeenCalledTimes(2);
      expect(card.style.width).toBe('200px');
      expect(card.style.height).toBe('100px');
    } finally {
      action.destroy();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      card.remove();
    }
  });

  it('does not resize a nested star when a descendant opts out of fist shrinking', () => {
    const surface = document.createElement('div');
    surface.dataset.draggable = '';
    surface.style.width = '500px';
    surface.style.height = '60px';
    surface.style.transform = 'translate(0px, 0px)';
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 500, 500, 60));
    const star = document.createElement('div');
    star.dataset.noFistShrink = '';
    star.append(document.createElement('button'));
    const hit = star.querySelector('button')!;
    surface.append(star);
    document.body.append(surface);

    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => hit,
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');
      now.mockReturnValue(1000);
      sendLandmarks(worker, [createFistLandmarks()]);

      expect(surface.style.width).toBe('500px');
      expect(surface.style.height).toBe('60px');
      expect(surface.style.transform).toBe('translate(0px, 0px)');
    } finally {
      gestureStore.stopGesture();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      surface.remove();
    }
  });

  it('does not resize a draggable surface that opts out of fist shrinking', () => {
    const surface = document.createElement('div');
    surface.dataset.draggable = '';
    surface.dataset.noFistShrink = '';
    surface.style.width = '500px';
    surface.style.height = '60px';
    surface.style.transform = 'translate(0px, 0px)';
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 500, 500, 60));
    document.body.append(surface);

    const pointerDown = vi.fn();
    surface.addEventListener('pointerdown', pointerDown);
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => surface,
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');

      now.mockReturnValue(1000);
      sendLandmarks(worker, [createFistLandmarks()]);

      expect(pointerDown).toHaveBeenCalledOnce();
      expect(surface.style.width).toBe('500px');
      expect(surface.style.height).toBe('60px');
      expect(surface.style.transform).toBe('translate(0px, 0px)');
    } finally {
      gestureStore.stopGesture();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      surface.remove();
    }
  });

  it('keeps a fist-grabbed card steady after reaching the viewport corner', () => {
    const card = document.createElement('div');
    card.dataset.draggable = '';
    card.style.transform = 'translate3d(0px, 0px, 0)';
    card.style.width = '200px';
    card.style.height = '100px';
    const layoutLeft = window.innerWidth / 2 - 100;
    const layoutTop = window.innerHeight / 2 - 50;
    vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => {
      const transform = card.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
      return new DOMRect(
        layoutLeft + (transform ? parseFloat(transform[1]) : 0),
        layoutTop + (transform ? parseFloat(transform[2]) : 0),
        Number.parseFloat(card.style.width),
        Number.parseFloat(card.style.height),
      );
    });
    document.body.append(card);

    const originalMargins = localStorage.getItem(ACTIVE_REGION_STORAGE_KEY);
    localStorage.setItem(ACTIVE_REGION_STORAGE_KEY, JSON.stringify(DEFAULT_ACTIVE_REGION));
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => card,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    const action = draggable(card, {});

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');
      const centerX = (DEFAULT_ACTIVE_REGION.left + 1 - DEFAULT_ACTIVE_REGION.right) / 2;
      const centerY = (DEFAULT_ACTIVE_REGION.top + 1 - DEFAULT_ACTIVE_REGION.bottom) / 2;
      const cornerX =
        DEFAULT_ACTIVE_REGION.left +
        (1 - DEFAULT_ACTIVE_REGION.left - DEFAULT_ACTIVE_REGION.right) * 0.995;
      const cornerY =
        DEFAULT_ACTIVE_REGION.top +
        (1 - DEFAULT_ACTIVE_REGION.top - DEFAULT_ACTIVE_REGION.bottom) * 0.995;

      now.mockReturnValue(1000);
      sendLandmarks(worker, [createFistLandmarks(centerX, centerY)]);
      now.mockReturnValue(1050);
      sendLandmarks(worker, [createFistLandmarks(cornerX, cornerY)]);

      const settledYPositions: number[] = [];
      const settledXPositions: number[] = [];
      for (let frame = 0; frame < 20; frame += 1) {
        now.mockReturnValue(1100 + frame * 50);
        const noise = frame % 2 === 0 ? 0.001 : -0.001;
        sendLandmarks(worker, [createFistLandmarks(cornerX, cornerY + noise)]);
        const transform = card.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
        settledXPositions.push(Number(transform?.[1]));
        settledYPositions.push(Number(transform?.[2]));
      }

      const finalYPositions = settledYPositions.slice(-5);
      expect(Math.max(...finalYPositions) - Math.min(...finalYPositions)).toBe(0);
      const finalXPositions = settledXPositions.slice(-5);
      expect(Math.max(...finalXPositions) - Math.min(...finalXPositions)).toBe(0);
      expect(card.getBoundingClientRect().right).toBe(window.innerWidth);
      expect(card.getBoundingClientRect().bottom).toBe(window.innerHeight);
    } finally {
      gestureStore.stopGesture();
      action.destroy();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      if (originalMargins === null) localStorage.removeItem(ACTIVE_REGION_STORAGE_KEY);
      else localStorage.setItem(ACTIVE_REGION_STORAGE_KEY, originalMargins);
      card.remove();
    }
  });

  it('hands a fist-grab to the other open hand until it closes and opens again', () => {
    const card = document.createElement('div');
    card.dataset.draggable = '';
    card.style.transform = 'translate3d(0px, 100px, 0)';
    card.style.width = '200px';
    card.style.height = '100px';
    vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() => {
      const transform = card.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
      const x = transform ? parseFloat(transform[1]) : 0;
      const y = transform ? parseFloat(transform[2]) : 0;
      return new DOMRect(
        100 + x,
        100 + y,
        Number.parseFloat(card.style.width),
        Number.parseFloat(card.style.height),
      );
    });
    const button = document.createElement('button');
    card.append(button);
    document.body.append(card);

    const pointerDown = vi.fn();
    const pointerMove = vi.fn();
    const pointerUp = vi.fn();
    button.addEventListener('pointerdown', pointerDown);
    button.addEventListener('pointermove', pointerMove);
    button.addEventListener('pointerup', pointerUp);

    const action = draggable(card, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });
    const originalDescriptor = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });

    try {
      const worker = startMockGesture();
      const now = vi.spyOn(performance, 'now');

      now.mockReturnValue(1000);
      sendHandedLandmarks(worker, [createFistLandmarks(0.35)], ['Left']);
      expect(pointerDown).toHaveBeenCalledOnce();
      expect(card.style.width).toBe('110px');

      now.mockReturnValue(1050);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.35), createOpenHandLandmarks(0.75)],
        ['Left', 'Right'],
      );
      expect(pointerMove).toHaveBeenCalled();
      const handedOffTransform = card.style.transform;
      const handoffMove = pointerMove.mock.calls[
        pointerMove.mock.calls.length - 1
      ][0] as PointerEvent;
      const margins = gestureStore.activeRegion;
      const expectedReceiverX =
        ((0.75 - margins.left) / (1 - margins.left - margins.right)) * window.innerWidth;
      expect(handoffMove.clientX).toBeCloseTo(expectedReceiverX);
      let rect = card.getBoundingClientRect();
      expect(gestureStore.cursorX).toBeCloseTo(rect.left + rect.width / 2);
      expect(gestureStore.cursorY).toBeCloseTo(rect.top + rect.height / 2);

      now.mockReturnValue(1100);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createOpenHandLandmarks(0.75)],
        ['Left', 'Right'],
      );
      expect(card.style.transform).toBe(handedOffTransform);
      expect(card.style.width).toBe('110px');
      rect = card.getBoundingClientRect();
      expect(gestureStore.cursorX).toBeCloseTo(rect.left + rect.width / 2);
      expect(gestureStore.cursorY).toBeCloseTo(rect.top + rect.height / 2);

      now.mockReturnValue(1150);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createFistLandmarks(0.75)],
        ['Left', 'Right'],
      );
      expect(card.style.width).toBe('110px');

      now.mockReturnValue(1200);
      sendHandedLandmarks(worker, [createFistLandmarks(0.6)], ['Left']);
      expect(pointerUp).not.toHaveBeenCalled();
      expect(card.style.width).toBe('110px');

      now.mockReturnValue(1250);
      const edgePalmX = 1 - margins.right / 2;
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createFistLandmarks(edgePalmX)],
        ['Left', 'Right'],
      );
      const edgeMove = pointerMove.mock.calls[pointerMove.mock.calls.length - 1][0] as PointerEvent;
      expect(edgeMove.clientX).toBeCloseTo(window.innerWidth);
      expect(pointerUp).not.toHaveBeenCalled();

      now.mockReturnValue(1300);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createOpenHandLandmarks(edgePalmX)],
        ['Left', 'Right'],
      );
      expect(pointerUp).not.toHaveBeenCalled();

      now.mockReturnValue(1350);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createFistLandmarks(edgePalmX)],
        ['Left', 'Right'],
      );
      expect(pointerUp).not.toHaveBeenCalled();
      expect(card.style.width).toBe('110px');

      now.mockReturnValue(1400);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createOpenHandLandmarks(edgePalmX)],
        ['Left', 'Right'],
      );
      now.mockReturnValue(1400 + GESTURE_CONFIG.fist.releaseConfirmMs - 1);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createOpenHandLandmarks(edgePalmX)],
        ['Left', 'Right'],
      );
      expect(pointerUp).not.toHaveBeenCalled();

      now.mockReturnValue(1400 + GESTURE_CONFIG.fist.releaseConfirmMs);
      sendHandedLandmarks(
        worker,
        [createFistLandmarks(0.6), createOpenHandLandmarks(edgePalmX)],
        ['Left', 'Right'],
      );
      expect(pointerUp).toHaveBeenCalledOnce();
      expect(card.style.width).toBe('200px');
      expect(card.style.height).toBe('100px');
    } finally {
      action.destroy();
      if (originalDescriptor) {
        Object.defineProperty(document, 'elementFromPoint', originalDescriptor);
      } else {
        Reflect.deleteProperty(document, 'elementFromPoint');
      }
      card.remove();
    }
  });

  it('suppresses pinch clicks while the reacquisition offset is still over 12px', () => {
    const clickTarget = document.createElement('button');
    const click = vi.fn();
    clickTarget.addEventListener('click', click);
    document.body.append(clickTarget);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => clickTarget,
    });

    const worker = startMockGesture();
    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(0);
    sendLandmarks(worker, [createHandLandmarks(0.4)]);
    now.mockReturnValue(50);
    sendLandmarks(worker, []);
    now.mockReturnValue(100);
    sendLandmarks(worker, [createMiddlePinchLandmarks(0.9)]);
    now.mockReturnValue(220);
    sendLandmarks(worker, [createMiddlePinchLandmarks(0.9)]);

    expect(gestureStore.cursorSource).toBe('gesture');
    expect(click).not.toHaveBeenCalled();
    clickTarget.remove();
  });

  it.each(['pointerdown', 'mousedown', 'auxclick', 'wheel'] as const)(
    'switches to mouse on a trusted %s even without movement',
    (eventType) => {
      const addEventListener = vi.spyOn(window, 'addEventListener');
      const worker = startMockGesture();
      sendLandmarks(worker, [createHandLandmarks(0.4)]);
      const listener = addEventListener.mock.calls.find(([type]) => type === eventType)?.[1];
      expect(listener).toBeDefined();

      const event = { isTrusted: true } as Event;
      if (typeof listener === 'function') listener(event);
      else listener!.handleEvent(event);

      expect(gestureStore.cursorSource).toBe('mouse');
    },
  );

  it('does not switch source for an untrusted pointerdown or wheel', () => {
    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    sendLandmarks(worker, [createHandLandmarks(0.4)]);

    for (const eventType of ['pointerdown', 'wheel']) {
      const listener = addEventListener.mock.calls.find(([type]) => type === eventType)?.[1];
      expect(listener).toBeDefined();
      const event = { isTrusted: false } as Event;
      if (typeof listener === 'function') listener(event);
      else listener!.handleEvent(event);
    }

    expect(gestureStore.cursorSource).toBe('gesture');
  });

  it('suppresses gesture clicks during recent trusted mouse activity', () => {
    const button = document.createElement('button');
    const click = vi.fn();
    button.addEventListener('click', click);
    document.body.append(button);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });

    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    const pointerMove = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(pointerMove).toBeDefined();
    invokeTrustedPointerMove(pointerMove!, 100, 100);

    const now = vi.spyOn(performance, 'now');
    for (let timestamp = 0; timestamp <= 200; timestamp += 10) {
      now.mockReturnValue(timestamp);
      sendLandmarks(worker, [createMiddlePinchLandmarks()]);
    }

    expect(gestureStore.cursorSource).toBe('gesture');
    expect(gestureStore.isMouseActive).toBe(true);
    expect(click).not.toHaveBeenCalled();
    button.remove();
  });

  it('suppresses gesture drag start during recent trusted mouse activity', () => {
    const button = document.createElement('button');
    const pointerDown = vi.fn();
    button.addEventListener('pointerdown', pointerDown);
    document.body.append(button);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });

    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    const pointerMove = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(pointerMove).toBeDefined();
    invokeTrustedPointerMove(pointerMove!, 100, 100);

    const now = vi.spyOn(performance, 'now');
    for (let timestamp = 0; timestamp <= 500; timestamp += 10) {
      now.mockReturnValue(timestamp);
      sendLandmarks(worker, [createIndexPinchLandmarks()]);
    }

    expect(gestureStore.isMouseActive).toBe(true);
    expect(pointerDown).not.toHaveBeenCalled();
    button.remove();
  });

  it('scrolls up with index finger raised and down with index+middle raised over a scrollable area', () => {
    const container = document.createElement('div');
    container.style.overflowY = 'auto';
    Object.defineProperty(container, 'scrollHeight', { configurable: true, value: 800 });
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(container, 'scrollBy', { configurable: true, value: undefined });
    container.scrollTop = 200;
    const message = document.createElement('p');
    container.append(message);
    document.body.append(container);

    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => message,
    });

    const worker = startMockGesture();
    const now = vi.spyOn(performance, 'now');

    now.mockReturnValue(1000);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.5)]);
    expect(container.scrollTop).toBe(200);

    now.mockReturnValue(1000 + GESTURE_CONFIG.scroll.confirmMs);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.5)]);
    expect(container.scrollTop).toBeLessThan(200);

    const afterFirstUp = container.scrollTop;
    now.mockReturnValue(1050 + GESTURE_CONFIG.scroll.confirmMs);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.5)]);
    expect(container.scrollTop).toBeLessThan(afterFirstUp);

    const beforeDown = container.scrollTop;
    now.mockReturnValue(1100 + GESTURE_CONFIG.scroll.confirmMs);
    sendLandmarks(worker, [createTwoFingerScrollLandmarks(0.5)]);
    expect(container.scrollTop).toBe(beforeDown);

    now.mockReturnValue(1100 + GESTURE_CONFIG.scroll.confirmMs * 2);
    sendLandmarks(worker, [createTwoFingerScrollLandmarks(0.5)]);
    expect(container.scrollTop).toBeGreaterThan(beforeDown);

    const afterFirstDown = container.scrollTop;
    now.mockReturnValue(1150 + GESTURE_CONFIG.scroll.confirmMs * 2);
    sendLandmarks(worker, [createTwoFingerScrollLandmarks(0.5)]);
    expect(container.scrollTop).toBeGreaterThan(afterFirstDown);

    container.remove();
  });

  it('does not scroll when pointer is outside a scrollable area or mouse is active', () => {
    const nonScrollable = document.createElement('div');
    nonScrollable.style.overflowY = 'hidden';
    Object.defineProperty(nonScrollable, 'scrollHeight', { configurable: true, value: 800 });
    Object.defineProperty(nonScrollable, 'clientHeight', { configurable: true, value: 200 });
    nonScrollable.scrollTop = 100;
    document.body.append(nonScrollable);

    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => nonScrollable,
    });

    const addEventListener = vi.spyOn(window, 'addEventListener');
    const worker = startMockGesture();
    const now = vi.spyOn(performance, 'now');

    now.mockReturnValue(1000);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.5)]);
    now.mockReturnValue(1000 + GESTURE_CONFIG.scroll.confirmMs);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.5)]);
    now.mockReturnValue(1050 + GESTURE_CONFIG.scroll.confirmMs);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.5)]);
    expect(nonScrollable.scrollTop).toBe(100);

    nonScrollable.remove();

    const scrollable = document.createElement('div');
    scrollable.style.overflowY = 'auto';
    Object.defineProperty(scrollable, 'scrollHeight', { configurable: true, value: 800 });
    Object.defineProperty(scrollable, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(scrollable, 'scrollBy', { configurable: true, value: undefined });
    scrollable.scrollTop = 100;
    document.body.append(scrollable);

    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => scrollable,
    });

    const pointerMove = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    invokeTrustedPointerMove(pointerMove!, 100, 100);

    now.mockReturnValue(2000);
    sendLandmarks(worker, [createTwoFingerScrollLandmarks(0.5)]);
    now.mockReturnValue(2000 + GESTURE_CONFIG.scroll.confirmMs);
    sendLandmarks(worker, [createTwoFingerScrollLandmarks(0.5)]);
    expect(scrollable.scrollTop).toBe(100);

    scrollable.remove();
  });

  it('releases magnet lock and scrolls even when pointer is over a button inside a scrollable container', () => {
    const container = document.createElement('div');
    container.style.overflowY = 'auto';
    Object.defineProperty(container, 'scrollHeight', { configurable: true, value: 800 });
    Object.defineProperty(container, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(container, 'scrollBy', { configurable: true, value: undefined });
    container.scrollTop = 300;

    const actionBtn = document.createElement('button');
    actionBtn.className = 'gesture-hoverable';
    container.append(actionBtn);
    document.body.append(container);

    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => actionBtn,
    });

    const worker = startMockGesture();
    const now = vi.spyOn(performance, 'now');

    now.mockReturnValue(1000);
    sendLandmarks(worker, [createOpenHandLandmarks(0.5)]);
    const { x: cursorPxX, y: cursorPxY } = gestureStore.lastGesturePos;

    vi.spyOn(actionBtn, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(cursorPxX - 50, cursorPxY - 50, 100, 100),
    );
    magnetRegistryRefresh();

    now.mockReturnValue(1200);
    sendLandmarks(worker, [createOpenHandLandmarks(0.53)]);
    expect(gestureStore.isMagnetLocked).toBe(true);

    now.mockReturnValue(1250);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.53)]);
    now.mockReturnValue(1250 + GESTURE_CONFIG.scroll.confirmMs);
    sendLandmarks(worker, [createIndexPointingLandmarks(0.53)]);

    expect(gestureStore.isMagnetLocked).toBe(false);
    expect(container.scrollTop).toBeLessThan(300);

    container.remove();
  });
});
