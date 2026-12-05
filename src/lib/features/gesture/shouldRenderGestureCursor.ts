export interface GestureCursorVisibility {
  isWindowFocused: boolean;
  isDocumentVisible: boolean;
  isCameraActive: boolean;
  cursorSource: 'mouse' | 'gesture';
  isCursorWithinViewport: boolean;
}

export function shouldRenderGestureCursor({
  isWindowFocused,
  isDocumentVisible,
  isCameraActive,
  cursorSource,
  isCursorWithinViewport,
}: GestureCursorVisibility): boolean {
  return (
    isWindowFocused &&
    isDocumentVisible &&
    isCameraActive &&
    cursorSource === 'gesture' &&
    isCursorWithinViewport
  );
}

export function isCursorWithinViewport(
  x: number,
  y: number,
  width: number,
  height: number,
): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < width && y < height;
}

export function setPointerSource(source: 'mouse' | 'gesture'): () => void {
  const root = document.documentElement;
  root.dataset.pointerSource = source;
  return () => {
    root.dataset.pointerSource = 'mouse';
  };
}
