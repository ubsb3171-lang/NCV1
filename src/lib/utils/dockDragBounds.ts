/**
 * Calculate the minimum and maximum allowed translation for the dock container
 * based on the element that should remain inside the viewport.
 */
import { getTopBoundary } from '$lib/utils/clampToWorkArea';

export interface DockDragMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function getDockDragBounds(
  starEl: HTMLElement,
  currentX: number,
  currentY: number,
  margins: DockDragMargins,
): { minX: number; maxX: number; minY: number; maxY: number } {
  const topBoundary = getTopBoundary();
  const starRect = starEl.getBoundingClientRect();
  const maxHorizontalMargin = Math.max(0, (window.innerWidth - starRect.width) / 2);
  const maxVerticalMargin = Math.max(0, (window.innerHeight - starRect.height) / 2);
  const topMargin = Math.min(margins.top, maxVerticalMargin);
  const right = Math.min(margins.right, maxHorizontalMargin);
  const bottom = Math.min(margins.bottom, maxVerticalMargin);
  const left = Math.min(margins.left, maxHorizontalMargin);
  // The submenu expands above the star by topMargin px.
  // We want: star screen top - topMargin >= topBoundary
  // => star screen top >= topBoundary + topMargin
  // Translation minY is: topBoundary + topMargin - starRect.top + currentY
  const minY = topBoundary + topMargin - starRect.top + currentY;
  return {
    minX: left - starRect.left + currentX,
    maxX: window.innerWidth - right - starRect.right + currentX,
    minY,
    maxY: window.innerHeight - bottom - starRect.bottom + currentY,
  };
}

export function getValidDockDragBounds(
  starEl: HTMLElement,
  currentX: number,
  currentY: number,
  margins: DockDragMargins,
): { minX: number; maxX: number; minY: number; maxY: number } | null {
  const rect = starEl.getBoundingClientRect();
  if (
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    !Number.isFinite(window.innerWidth) ||
    !Number.isFinite(window.innerHeight) ||
    window.innerWidth <= 0 ||
    window.innerHeight <= 0
  ) {
    return null;
  }

  if (!Object.values(margins).every((margin) => Number.isFinite(margin) && margin >= 0)) {
    return null;
  }
  const bounds = getDockDragBounds(starEl, currentX, currentY, margins);
  if (!Object.values(bounds).every(Number.isFinite) || bounds.minX > bounds.maxX) {
    return null;
  }
  // When the titlebar boundary forces minY above maxY (tiny viewport), pin maxY to minY
  // so the dock can still be placed — it just can't move vertically in that edge case.
  if (bounds.minY > bounds.maxY) {
    bounds.maxY = bounds.minY;
  }
  return bounds;
}

export function clampDockPositionToViewport(
  starEl: HTMLElement,
  positionX: number,
  positionY: number,
  margins: DockDragMargins,
): { x: number; y: number } | null {
  if (!Number.isFinite(positionX) || !Number.isFinite(positionY)) return null;

  const bounds = getValidDockDragBounds(starEl, positionX, positionY, margins);
  if (!bounds) return null;

  return {
    x: Math.max(bounds.minX, Math.min(positionX, bounds.maxX)),
    y: Math.max(bounds.minY, Math.min(positionY, bounds.maxY)),
  };
}

/**
 * Clamp a proposed new position inside the allowed bounds.
 */
export function clampDockPosition(
  startX: number,
  startY: number,
  dx: number,
  dy: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): { x: number; y: number } {
  return {
    x: Math.max(minX, Math.min(startX + dx, maxX)),
    y: Math.max(minY, Math.min(startY + dy, maxY)),
  };
}
