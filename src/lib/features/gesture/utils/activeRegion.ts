export interface ActiveRegionMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface NormalizedPosition {
  x: number;
  y: number;
}

export type ActiveRegionCorner = 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft';

export const ACTIVE_REGION_STORAGE_KEY = 'nova-gesture-active-region';

export const DEFAULT_ACTIVE_REGION: ActiveRegionMargins = {
  left: 0.1,
  right: 0.1,
  top: 0.14,
  bottom: 0.1,
};

const CORNER_ORDER: ActiveRegionCorner[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

export function mapToActiveRegion(
  position: NormalizedPosition,
  margins: ActiveRegionMargins,
): NormalizedPosition {
  const width = 1 - margins.left - margins.right;
  const height = 1 - margins.top - margins.bottom;
  return {
    x: clamp((position.x - margins.left) / width),
    y: clamp((position.y - margins.top) / height),
  };
}

export function isHandNearFrameEdge(
  landmarks: readonly NormalizedPosition[],
  edgeGuardPct: number,
): boolean {
  for (const index of [0, 5, 9, 4, 8, 12]) {
    const landmark = landmarks[index];
    if (!landmark || !Number.isFinite(landmark.x) || !Number.isFinite(landmark.y)) return true;
    if (
      landmark.x <= edgeGuardPct ||
      landmark.x >= 1 - edgeGuardPct ||
      landmark.y <= edgeGuardPct ||
      landmark.y >= 1 - edgeGuardPct
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Hysteresis version of the edge guard.
 *
 * The guard activates when any anchor landmark is within `enterPct` of the
 * frame edge, but deactivates only when ALL anchor landmarks are beyond
 * `leavePct` from every edge. This prevents rapid on/off toggling at the
 * boundary.
 *
 * @param currentlyActive  Whether the guard is already active.
 * @param landmarks        Raw MediaPipe normalized landmarks.
 * @param enterPct         Fraction from frame edge that triggers activation.
 * @param leavePct         Fraction from frame edge required for deactivation (must be ≥ enterPct).
 */
export function isHandNearFrameEdgeHysteresis(
  currentlyActive: boolean,
  landmarks: readonly NormalizedPosition[],
  enterPct: number,
  leavePct: number,
): boolean {
  const checkPct = currentlyActive ? leavePct : enterPct;
  for (const index of [0, 5, 9, 4, 8, 12]) {
    const landmark = landmarks[index];
    if (!landmark || !Number.isFinite(landmark.x) || !Number.isFinite(landmark.y)) return true;
    if (
      landmark.x <= checkPct ||
      landmark.x >= 1 - checkPct ||
      landmark.y <= checkPct ||
      landmark.y >= 1 - checkPct
    ) {
      return true;
    }
  }
  return false;
}

export function isActiveRegionMargins(value: unknown): value is ActiveRegionMargins {
  if (!value || typeof value !== 'object') return false;
  const m = value as { left?: unknown; right?: unknown; top?: unknown; bottom?: unknown };
  const vals = [m.left, m.right, m.top, m.bottom];
  if (vals.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    return false;
  }
  const left = m.left as number;
  const right = m.right as number;
  const top = m.top as number;
  const bottom = m.bottom as number;
  return (
    left >= 0 &&
    right >= 0 &&
    top >= 0 &&
    bottom >= 0 &&
    left < 0.5 &&
    right < 0.5 &&
    top < 0.5 &&
    bottom < 0.5 &&
    left + right < 1 &&
    top + bottom < 1
  );
}

export function parseActiveRegionMargins(serialized: string | null): ActiveRegionMargins {
  if (!serialized) return { ...DEFAULT_ACTIVE_REGION };
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (error) {
    if (error instanceof SyntaxError) return { ...DEFAULT_ACTIVE_REGION };
    throw error;
  }
  return isActiveRegionMargins(parsed) ? parsed : { ...DEFAULT_ACTIVE_REGION };
}

export function saveActiveRegionMargins(margins: ActiveRegionMargins): void {
  if (!isActiveRegionMargins(margins)) {
    throw new RangeError('Active-region margins must be finite values between 0 and 0.5.');
  }
  localStorage.setItem(ACTIVE_REGION_STORAGE_KEY, JSON.stringify(margins));
}

export function getActiveRegionMargins(): ActiveRegionMargins {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_ACTIVE_REGION };
  return parseActiveRegionMargins(localStorage.getItem(ACTIVE_REGION_STORAGE_KEY));
}

export function marginsFromCalibrationCorners(
  corners: Partial<Record<ActiveRegionCorner, NormalizedPosition>>,
): ActiveRegionMargins | null {
  if (CORNER_ORDER.some((corner) => !corners[corner])) return null;
  const topLeft = corners.topLeft!;
  const topRight = corners.topRight!;
  const bottomRight = corners.bottomRight!;
  const bottomLeft = corners.bottomLeft!;
  const margins = {
    left: (topLeft.x + bottomLeft.x) / 2,
    right: 1 - (topRight.x + bottomRight.x) / 2,
    top: (topLeft.y + topRight.y) / 2,
    bottom: 1 - (bottomLeft.y + bottomRight.y) / 2,
  };
  return isActiveRegionMargins(margins) ? margins : null;
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}
