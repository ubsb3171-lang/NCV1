import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHandLossGrace } from '$lib/features/gesture/utils/handLossGrace';
import { createDockDragEvents, DOCK_DRAG_END_EVENT, matchesDragPointer } from '../dockDragEvents';

describe('dock drag events', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function startDrag() {
    const node = document.createElement('div');
    document.body.append(node);
    const onStart = vi.fn(() => true);
    const onMove = vi.fn();
    const onEnd = vi.fn();
    const controller = createDockDragEvents(node, { onStart, onMove, onEnd });
    node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0 }));

    return { node, onStart, onMove, onEnd, controller };
  }

  it('ends a drag on mouseup, pointerup, and pointer cancellation', () => {
    const first = startDrag();
    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(first.onEnd).toHaveBeenCalledTimes(1);
    first.controller.destroy();
    first.node.remove();

    const second = startDrag();
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
    expect(second.onEnd).toHaveBeenCalledTimes(1);
    second.controller.destroy();
    second.node.remove();

    const third = startDrag();
    window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }));
    expect(third.onEnd).toHaveBeenCalledTimes(1);
    third.controller.destroy();
    third.node.remove();
  });

  it('ends a drag when the hand remains lost beyond the grace period', () => {
    vi.useFakeTimers();
    const { node, onEnd, controller } = startDrag();
    const grace = createHandLossGrace(
      () => window.dispatchEvent(new CustomEvent(DOCK_DRAG_END_EVENT)),
      250,
    );
    grace.schedule();
    vi.advanceTimersByTime(250);

    expect(onEnd).toHaveBeenCalledTimes(1);
    controller.destroy();
    node.remove();
    vi.useRealTimers();
  });

  it.each(['DRAG_END', 'gesture-stop'])('ends a drag on %s', () => {
    const { node, onEnd, controller } = startDrag();
    window.dispatchEvent(new CustomEvent(DOCK_DRAG_END_EVENT));

    expect(onEnd).toHaveBeenCalledTimes(1);
    controller.destroy();
    node.remove();
  });

  it('ends a drag on window blur and Escape', () => {
    const first = startDrag();
    window.dispatchEvent(new Event('blur'));
    expect(first.onEnd).toHaveBeenCalledOnce();
    first.controller.destroy();
    first.node.remove();

    const second = startDrag();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(second.onEnd).toHaveBeenCalledOnce();
    second.controller.destroy();
    second.node.remove();
  });

  it('ignores pointer events from a different source during an active drag', () => {
    const { node, onStart, onMove, controller } = startDrag();
    node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, button: 0 }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, clientX: 20 }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 30 }));

    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove.mock.calls[0][0].clientX).toBe(30);
    expect(
      matchesDragPointer({ pointerId: 1, isTrusted: true }, { pointerId: 1, isTrusted: false }),
    ).toBe(false);
    expect(
      matchesDragPointer({ pointerId: 1, isTrusted: false }, { pointerId: 1, isTrusted: false }),
    ).toBe(true);
    controller.destroy();
    node.remove();
  });
});
