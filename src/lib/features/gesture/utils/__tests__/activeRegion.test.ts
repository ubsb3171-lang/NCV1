import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACTIVE_REGION,
  marginsFromCalibrationCorners,
  mapToActiveRegion,
  parseActiveRegionMargins,
  type NormalizedPosition,
} from '../activeRegion';
import { isHandNearFrameEdge, isHandNearFrameEdgeHysteresis } from '../activeRegion';

describe('active camera region', () => {
  it('maps each default margin boundary exactly to its viewport edge', () => {
    expect(mapToActiveRegion({ x: 0.1, y: 0.14 }, DEFAULT_ACTIVE_REGION)).toEqual({
      x: 0,
      y: 0,
    });
    expect(mapToActiveRegion({ x: 0.9, y: 0.9 }, DEFAULT_ACTIVE_REGION)).toEqual({
      x: 1,
      y: 1,
    });
    expect(mapToActiveRegion({ x: 0.1, y: 0.9 }, DEFAULT_ACTIVE_REGION)).toEqual({
      x: 0,
      y: 1,
    });
    expect(mapToActiveRegion({ x: 0.9, y: 0.14 }, DEFAULT_ACTIVE_REGION)).toEqual({
      x: 1,
      y: 0,
    });
  });

  it('maps palms at default margins to all four corners while the landmarks remain 3% inside', () => {
    const anchors = [
      { x: 0.1, y: 0.14 },
      { x: 0.9, y: 0.14 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ];
    const expected = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];

    anchors.forEach((anchor, index) => {
      const landmarks = Array.from({ length: 21 }, () => ({ ...anchor }));
      landmarks[0] = { x: Math.max(0.03, anchor.x), y: Math.max(0.03, anchor.y) };
      landmarks[9] = { ...landmarks[0] };
      expect(mapToActiveRegion(anchor, DEFAULT_ACTIVE_REGION)).toEqual(expected[index]);
      expect(landmarks.every((point) => point.x >= 0.03 && point.y >= 0.03)).toBe(true);
    });
  });

  it('derives margins from four calibration anchor samples and falls back on invalid storage', () => {
    const corners: Record<
      'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft',
      NormalizedPosition
    > = {
      topLeft: { x: 0.12, y: 0.15 },
      topRight: { x: 0.88, y: 0.15 },
      bottomRight: { x: 0.88, y: 0.9 },
      bottomLeft: { x: 0.12, y: 0.9 },
    };
    const margins = marginsFromCalibrationCorners(corners);

    expect(margins!.left).toBeCloseTo(0.12, 10);
    expect(margins!.right).toBeCloseTo(0.12, 10);
    expect(margins!.top).toBeCloseTo(0.15, 10);
    expect(margins!.bottom).toBeCloseTo(0.1, 10);
    expect(parseActiveRegionMargins(JSON.stringify(margins))).toEqual(margins);
    expect(parseActiveRegionMargins('{invalid')).toEqual(DEFAULT_ACTIVE_REGION);
    expect(parseActiveRegionMargins(JSON.stringify({ left: 0.8 }))).toEqual(DEFAULT_ACTIVE_REGION);
  });

  it('guards interaction if any of the six anchor landmarks approaches the frame edge', () => {
    const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
    expect(isHandNearFrameEdge(landmarks, 0.03)).toBe(false);

    for (const index of [0, 5, 9, 4, 8, 12]) {
      const nearEdge = landmarks.map((point) => ({ ...point }));
      nearEdge[index] = { x: 0.03, y: 0.5 };
      expect(isHandNearFrameEdge(nearEdge, 0.03)).toBe(true);
    }
  });
});

// ─── isHandNearFrameEdgeHysteresis ───────────────────────────────────────────
describe('isHandNearFrameEdgeHysteresis', () => {
  const safe = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  const enterPct = 0.03;
  const leavePct = 0.07;

  function landmarksAtY(y: number): NormalizedPosition[] {
    const lm = safe.map((p) => ({ ...p }));
    // Put landmark 4 (thumb tip) at y – simulates fingertip near top edge
    lm[4] = { x: 0.5, y };
    return lm;
  }

  it('does not activate when guard is off and all landmarks are safe', () => {
    expect(isHandNearFrameEdgeHysteresis(false, safe, enterPct, leavePct)).toBe(false);
  });

  it('activates when guard is off and a landmark crosses enterPct', () => {
    const atEdge = landmarksAtY(0.02); // y=0.02 < enterPct=0.03
    expect(isHandNearFrameEdgeHysteresis(false, atEdge, enterPct, leavePct)).toBe(true);
  });

  it('stays active (hysteresis) when guard is on and landmark is between enter and leave', () => {
    // y=0.05 > enterPct (0.03) but < leavePct (0.07) → guard should STAY on
    const between = landmarksAtY(0.05);
    expect(isHandNearFrameEdgeHysteresis(true, between, enterPct, leavePct)).toBe(true);
  });

  it('deactivates only when guard is on and ALL landmarks exceed leavePct', () => {
    // y=0.08 > leavePct (0.07) for all landmarks → guard should deactivate
    const clear = landmarksAtY(0.08);
    expect(isHandNearFrameEdgeHysteresis(true, clear, enterPct, leavePct)).toBe(false);
  });

  it('stays active when guard is on and landmark is exactly at leavePct boundary', () => {
    // y exactly equal to leavePct – boundary: landmark.y <= leavePct → true
    const atBoundary = landmarksAtY(leavePct);
    expect(isHandNearFrameEdgeHysteresis(true, atBoundary, enterPct, leavePct)).toBe(true);
  });

  it('returns true for missing or non-finite landmark regardless of guard state', () => {
    const withNaN = safe.map((p) => ({ ...p }));
    withNaN[0] = { x: NaN, y: 0.5 };
    expect(isHandNearFrameEdgeHysteresis(false, withNaN, enterPct, leavePct)).toBe(true);
    expect(isHandNearFrameEdgeHysteresis(true, withNaN, enterPct, leavePct)).toBe(true);
  });
});
