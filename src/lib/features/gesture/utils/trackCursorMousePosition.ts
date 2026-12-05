export function isTrustedMousePointerMove(
  event: Pick<PointerEvent, 'isTrusted' | 'pointerType'>,
): boolean {
  return event.isTrusted && event.pointerType === 'mouse';
}

export function trackCursorMousePosition(onMove: (x: number, y: number) => void): () => void {
  function onMouseMove(event: MouseEvent) {
    if (!event.isTrusted) return;
    onMove(event.clientX, event.clientY);
  }

  function onPointerMove(event: PointerEvent) {
    if (!isTrustedMousePointerMove(event)) return;
    onMove(event.clientX, event.clientY);
  }

  window.addEventListener('mousemove', onMouseMove, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });

  return () => {
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('pointermove', onPointerMove, true);
  };
}
