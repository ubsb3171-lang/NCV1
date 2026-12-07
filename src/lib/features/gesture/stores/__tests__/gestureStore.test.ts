import { afterEach, describe, expect, it, vi } from 'vitest';
import { draggable } from '$lib/actions/draggable';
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
    const wristX = 1 - palmX;
    const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    landmarks[0] = { x: wristX, y: 0.5, z: 0 };
    landmarks[4] = { x: wristX, y: 0.25, z: 0 };
    landmarks[8] = { x: wristX + 0.2, y: 0.25, z: 0 };
    landmarks[9] = { x: wristX, y: 0.4, z: 0 };
    landmarks[12] = { x: wristX + 0.2, y: 0.4, z: 0 };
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

  function createFistLandmarks(palmX = 0.4) {
    const landmarks = createHandLandmarks(palmX);
    const wristX = landmarks[0].x;
    for (const index of [5, 9, 13, 17]) {
      landmarks[index] = { x: wristX, y: 0.4, z: 0 };
    }
    for (const index of [8, 12, 16, 20]) {
      landmarks[index] = { x: wristX, y: 0.45, z: 0 };
    }
    landmarks[4] = { x: wristX, y: 0.35, z: 0 };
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

  it('uses the physical right hand for the cursor and lets the left hand click it', () => {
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
        // The camera frames are unmirrored, so MediaPipe's labels are opposite
        // to the physical hands. The physical left hand is listed first here.
        sendHandedLandmarks(worker, [leftHand, rightHand], ['Right', 'Left']);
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
        ['Right', 'Left'],
      );
      now.mockReturnValue(350);
      sendHandedLandmarks(
        worker,
        [createIndexPinchLandmarks(0.75), createIndexPinchLandmarks(0.25)],
        ['Right', 'Left'],
      );

      expect(firstDown).toHaveBeenCalledOnce();
      expect(secondDown).toHaveBeenCalledOnce();
      expect((firstDown.mock.calls[0][0] as PointerEvent).pointerId).toBe(1);
      expect((secondDown.mock.calls[0][0] as PointerEvent).pointerId).toBe(2);

      now.mockReturnValue(400);
      sendHandedLandmarks(
        worker,
        [createIndexPinchLandmarks(0.65), createIndexPinchLandmarks(0.35)],
        ['Right', 'Left'],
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

      now.mockReturnValue(400);
      sendHandedLandmarks(
        worker,
        [createIndexPinchLandmarks(0.75), createIndexPinchLandmarks(0.25)],
        ['Right', 'Left'],
      );
      expect(phases.some(({ phase, scale }) => phase === 'move' && (scale ?? 0) > 1)).toBe(true);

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

  it('starts resize from a ring pinch on a resizable handle and ends on release', () => {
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

      now.mockReturnValue(1400);
      sendLandmarks(worker, [createRingPinchLandmarks(0.45)]);
      expect(pointerMove).toHaveBeenCalled();

      now.mockReturnValue(1410);
      sendLandmarks(worker, [createHandLandmarks(0.4)]);
      now.mockReturnValue(1460);
      sendLandmarks(worker, [createHandLandmarks(0.4)]);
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

  it('shrinks a draggable element during a fist grab and restores scale on open hand', () => {
    const card = document.createElement('div');
    card.dataset.draggable = '';
    card.style.transform = 'translate3d(0px, 100px, 0)';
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
      expect((pointerDown.mock.calls[0][0] as PointerEvent).pointerType).toBe('gesture-grab');
      expect(card.style.getPropertyValue('scale')).toBe('0.55');

      now.mockReturnValue(1050);
      sendLandmarks(worker, [createFistLandmarks(0.6)]);
      expect(pointerMove).toHaveBeenCalled();

      now.mockReturnValue(1100);
      sendLandmarks(worker, [createOpenHandLandmarks(0.6)]);
      expect(pointerUp).toHaveBeenCalledOnce();
      expect(card.style.getPropertyValue('scale')).toBe('');
      expect(card.style.transform).not.toBe('translate3d(0px, 100px, 0)');

      now.mockReturnValue(1150);
      sendLandmarks(worker, [createFistLandmarks(0.6)]);
      expect(card.style.getPropertyValue('scale')).toBe('0.55');
      gestureStore.stopGesture();
      expect(pointerUp).toHaveBeenCalledTimes(2);
      expect(card.style.getPropertyValue('scale')).toBe('');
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
});
