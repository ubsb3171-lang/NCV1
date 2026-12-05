// src/lib/utils/clampToWorkArea.ts

/** Returns the current top boundary (title bar bottom edge) in px. */
export function getTopBoundary(): number {
  if (typeof document === 'undefined') return 32;
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue('--titlebar-height')
    .trim();
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 32;
}

export interface WorkAreaRect {
  left: number; // element's proposed left edge (screen coords)
  top: number; // element's proposed top edge (screen coords)
  width: number; // element's width
  height: number; // element's height
}

/**
 * Clamp a proposed element position so it never goes under the title bar.
 * Also keeps at least EDGE_MARGIN px of the element visible on left/right/bottom.
 * If the element is taller than the available area, its top is pinned to topBoundary.
 *
 * @param proposed  - { left, top, width, height } of the element in screen coords
 * @param topBoundary - optional override; defaults to getTopBoundary()
 * @returns { left, top } clamped position
 */
export const EDGE_MARGIN = 40; // min px of element visible on left/right/bottom edges

export function clampToWorkArea(
  proposed: WorkAreaRect,
  topBoundary?: number,
): { left: number; top: number } {
  const tb = topBoundary ?? getTopBoundary();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1920;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 1080;

  // Top: element top must be >= tb (never under the bar)
  const top = Math.max(tb, proposed.top);

  // Left: at least EDGE_MARGIN of element must remain visible
  const left = Math.max(
    EDGE_MARGIN - proposed.width, // left edge: element must not go fully off left
    Math.min(proposed.left, vw - EDGE_MARGIN), // right edge: element must not go fully off right
  );

  return { left, top };
}

/**
 * Clamp a translate3d position (used by draggable.ts / ChatWindow / SettingsBox).
 * The element is positioned at (nodeLeft + tx, nodeTop + ty) where nodeLeft/nodeTop
 * are from the element's CSS `left`/`top` (usually 0 for translate-only elements).
 *
 * @param tx - proposed translateX
 * @param ty - proposed translateY
 * @param nodeRect - element's bounding rect AT ZERO translation (or current rect minus current translation)
 * @param topBoundary - optional override
 */
export function clampTranslate(
  tx: number,
  ty: number,
  nodeRect: { left: number; top: number; width: number; height: number },
  topBoundary?: number,
): { tx: number; ty: number } {
  // The element's screen position when translated by (tx, ty):
  //   screenLeft = nodeRect.left + tx
  //   screenTop  = nodeRect.top  + ty
  // We want screenTop >= topBoundary => ty >= topBoundary - nodeRect.top
  const tb = topBoundary ?? getTopBoundary();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1920;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 1080;

  const minTy = tb - nodeRect.top;
  const clampedTy = Math.max(minTy, ty);

  // Left/right: keep EDGE_MARGIN visible
  const minTx = EDGE_MARGIN - nodeRect.width - nodeRect.left;
  const maxTx = vw - EDGE_MARGIN - nodeRect.left;
  const clampedTx = Math.max(minTx, Math.min(tx, maxTx));

  return { tx: clampedTx, ty: clampedTy };
}
