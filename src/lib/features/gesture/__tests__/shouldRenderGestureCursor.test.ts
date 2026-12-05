import { describe, expect, it } from 'vitest';
import {
  isCursorWithinViewport,
  setPointerSource,
  shouldRenderGestureCursor,
  type GestureCursorVisibility,
} from '../shouldRenderGestureCursor';
import { getAuthorCursorShapeAtPoint } from '../cursorAppearance';

const handMode: GestureCursorVisibility = {
  isWindowFocused: true,
  isDocumentVisible: true,
  isCameraActive: true,
  cursorSource: 'gesture',
  isCursorWithinViewport: true,
};

describe('shouldRenderGestureCursor', () => {
  it('renders while gesture is active even when the hand is temporarily lost', () => {
    const cleanup = setPointerSource('gesture');
    expect(document.documentElement.dataset.pointerSource).toBe('gesture');
    expect(shouldRenderGestureCursor(handMode)).toBe(true);
    expect(shouldRenderGestureCursor({ ...handMode, cursorSource: 'mouse' })).toBe(false);
    cleanup();
  });

  it('falls back to the OS cursor when the camera stops, focus is lost, or the cursor is clipped', () => {
    expect(shouldRenderGestureCursor({ ...handMode, isCameraActive: false })).toBe(false);
    expect(shouldRenderGestureCursor({ ...handMode, isWindowFocused: false })).toBe(false);
    expect(shouldRenderGestureCursor({ ...handMode, isDocumentVisible: false })).toBe(false);
    expect(shouldRenderGestureCursor({ ...handMode, isCursorWithinViewport: false })).toBe(false);
  });

  it('checks cursor position against the viewport', () => {
    expect(isCursorWithinViewport(0, 0, 800, 600)).toBe(true);
    expect(isCursorWithinViewport(799, 599, 800, 600)).toBe(true);
    expect(isCursorWithinViewport(800, 300, 800, 600)).toBe(false);
    expect(isCursorWithinViewport(-1, 300, 800, 600)).toBe(false);
    expect(isCursorWithinViewport(Number.NaN, 0, 800, 600)).toBe(false);
  });

  it('resets the root pointer source when the effect is torn down', () => {
    const cleanup = setPointerSource('gesture');
    expect(document.documentElement.dataset.pointerSource).toBe('gesture');

    cleanup();

    expect(document.documentElement.dataset.pointerSource).toBe('mouse');
  });

  it.each([
    ['auto', 'arrow'],
    ['pointer', 'pointer'],
    ['text', 'text'],
    ['grab', 'grab'],
    ['grabbing', 'grabbing'],
    ['not-allowed', 'not-allowed'],
  ] as const)('reads author cursor shape %s with the gesture override lifted', (cursor, shape) => {
    const target = document.createElement('button');
    target.style.cursor = cursor;
    document.body.append(target);
    const originalElementFromPoint = document.elementFromPoint;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => target,
    });
    document.documentElement.dataset.pointerSource = 'gesture';

    expect(getAuthorCursorShapeAtPoint(20, 20)).toBe(shape);
    expect(document.documentElement.dataset.pointerSource).toBe('gesture');

    target.remove();
    if (originalElementFromPoint) {
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: originalElementFromPoint,
      });
    } else {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
    delete document.documentElement.dataset.pointerSource;
  });
});
