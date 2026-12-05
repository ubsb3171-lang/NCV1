import { afterEach, describe, expect, it, vi } from 'vitest';
import { isTrustedMousePointerMove, trackCursorMousePosition } from '../trackCursorMousePosition';

let stopTracking: (() => void) | undefined;

afterEach(() => {
  stopTracking?.();
  stopTracking = undefined;
  vi.restoreAllMocks();
});

function invokeTrustedPointerMove(
  listener: EventListenerOrEventListenerObject,
  x: number,
  y: number,
) {
  const event = { isTrusted: true, pointerType: 'mouse', clientX: x, clientY: y } as PointerEvent;
  if (typeof listener === 'function') {
    listener(event);
  } else {
    listener.handleEvent(event);
  }
}

describe('trackCursorMousePosition', () => {
  it('recognizes trusted mouse pointers', () => {
    expect(isTrustedMousePointerMove({ isTrusted: true, pointerType: 'mouse' })).toBe(true);
    expect(isTrustedMousePointerMove({ isTrusted: true, pointerType: 'touch' })).toBe(false);
    expect(isTrustedMousePointerMove({ isTrusted: false, pointerType: 'mouse' })).toBe(false);
  });

  it('ignores untrusted mouse and pointer moves', () => {
    let position = { x: 0, y: 0 };
    const onMove = vi.fn((x: number, y: number) => {
      position = { x, y };
    });
    stopTracking = trackCursorMousePosition(onMove);

    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 240, clientY: 160 }));
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        clientX: 320,
        clientY: 200,
        pointerType: 'mouse',
      }),
    );

    expect(onMove).not.toHaveBeenCalled();
    expect(position).toEqual({ x: 0, y: 0 });
  });

  it('tracks a trusted pointermove', () => {
    const onMove = vi.fn();
    const addEventListener = vi.spyOn(window, 'addEventListener');
    stopTracking = trackCursorMousePosition(onMove);

    const listener = addEventListener.mock.calls.find(([type]) => type === 'pointermove')?.[1];
    expect(listener).toBeDefined();
    invokeTrustedPointerMove(listener!, 240, 160);

    expect(onMove).toHaveBeenCalledWith(240, 160);
  });
});
