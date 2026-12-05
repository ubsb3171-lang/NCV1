export const DOCK_DRAG_END_EVENT = 'dock-drag-end';

export type PointerSource = {
  pointerId: number;
  isTrusted: boolean;
};

type DragEndEvent = PointerEvent | MouseEvent;

export function matchesDragPointer(
  event: Pick<PointerEvent, 'pointerId' | 'isTrusted'>,
  source: PointerSource | null,
): boolean {
  return (
    source !== null && event.pointerId === source.pointerId && event.isTrusted === source.isTrusted
  );
}

export function createDockDragEvents(
  node: HTMLElement,
  handlers: {
    onStart: (event: PointerEvent) => boolean;
    onMove: (event: PointerEvent) => void;
    onEnd: (event?: DragEndEvent) => void;
  },
) {
  let pointerSource: PointerSource | null = null;

  function isSamePointer(event: PointerEvent): boolean {
    return matchesDragPointer(event, pointerSource);
  }

  function endDrag(event?: DragEndEvent) {
    if (!pointerSource) return;
    if (event && event.isTrusted !== pointerSource.isTrusted) return;
    if (event && 'pointerId' in event && event.pointerId !== pointerSource.pointerId) {
      return;
    }

    pointerSource = null;
    handlers.onEnd(event);
  }

  function onPointerDown(event: PointerEvent) {
    if (pointerSource || !handlers.onStart(event)) return;
    pointerSource = { pointerId: event.pointerId, isTrusted: event.isTrusted };
  }

  function onPointerMove(event: PointerEvent) {
    if (isSamePointer(event)) handlers.onMove(event);
  }

  function onPointerUp(event: PointerEvent) {
    endDrag(event);
  }

  function onPointerCancel(event: PointerEvent) {
    endDrag(event);
  }

  function onMouseUp(event: MouseEvent) {
    endDrag(event);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') endDrag();
  }

  function onForceEnd() {
    endDrag();
  }

  node.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('blur', onForceEnd);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener(DOCK_DRAG_END_EVENT, onForceEnd);

  return {
    destroy() {
      node.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onForceEnd);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(DOCK_DRAG_END_EVENT, onForceEnd);
      endDrag();
    },
  };
}
