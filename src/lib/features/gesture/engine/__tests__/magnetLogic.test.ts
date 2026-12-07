// magnetLogic.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { MagnetLogic } from '../magnetLogic';
import type { MagnetTarget } from '../../utils/magnetRegistry';

function makeTarget(left: number, top: number, right: number, bottom: number): MagnetTarget {
  const rect = {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
  const el = document.createElement('div');
  return { el, rect };
}

// captureRadiusPx=4 (contact fringe), releaseRadiusPx=24 (small sticky zone)
const CFG = { enabled: true, captureRadiusPx: 4, releaseRadiusPx: 24 };

describe('MagnetLogic', () => {
  let magnet: MagnetLogic;
  let targets: MagnetTarget[];

  beforeEach(() => {
    magnet = new MagnetLogic();
    // A single button at (200,200)–(300,240)
    targets = [makeTarget(200, 200, 300, 240)];
  });

  it('returns raw position when disabled', () => {
    const result = magnet.update(100, 100, targets, { ...CFG, enabled: false }, false);
    expect(result.isLocked).toBe(false);
    expect(result.displayX).toBe(100);
    expect(result.displayY).toBe(100);
  });

  it('does not lock when cursor is far from button edge', () => {
    // Cursor at (190,220): distToRect = 10 > captureRadiusPx(4) → no snap
    const result = magnet.update(190, 220, targets, CFG, false);
    expect(result.isLocked).toBe(false);
  });

  it('locks when cursor is inside the button (distToRect=0)', () => {
    // Cursor at (250,220): inside rect → distToRect=0 < 4 → snaps to center
    const result = magnet.update(250, 220, targets, CFG, false);
    expect(result.isLocked).toBe(true);
    expect(result.lockedEl).toBe(targets[0].el);
    expect(result.displayX).toBe(250); // center X = (200+300)/2
    expect(result.displayY).toBe(220); // center Y = (200+240)/2
  });

  it('locks when cursor is within captureRadiusPx of button edge', () => {
    // Cursor at (198,220): distToRect=2 < 4 → snaps
    const result = magnet.update(198, 220, targets, CFG, false);
    expect(result.isLocked).toBe(true);
  });

  it('uses the wider capture radius for resize handles', () => {
    const handle = makeTarget(200, 200, 210, 230);
    handle.el.dataset.resizeHandle = 'e';

    const result = magnet.update(192, 215, [handle], { ...CFG, resizeCaptureRadiusPx: 10 }, false);

    expect(result.isLocked).toBe(true);
    expect(result.lockedEl).toBe(handle.el);
  });

  it('stays locked while rawCursor is within releaseRadiusPx of button edge', () => {
    // Lock first (cursor inside)
    magnet.update(250, 220, targets, CFG, false);
    // Move to (180,220): distToRect from rect edge (200,220) = 20 < 24 → stays locked
    const result = magnet.update(180, 220, targets, CFG, false);
    expect(result.isLocked).toBe(true);
  });

  it('releases when rawCursor exceeds releaseRadiusPx from button edge', () => {
    magnet.update(250, 220, targets, CFG, false);
    // cursor at (174,220) → distToRect from rect edge (200,220) = 26 > 24 → releases
    const result = magnet.update(174, 220, targets, CFG, false);
    expect(result.isLocked).toBe(false);
    expect(result.displayX).toBe(174);
  });

  it('drops lock immediately when frozen=true (drag)', () => {
    magnet.update(250, 220, targets, CFG, false);
    const result = magnet.update(250, 220, targets, CFG, true);
    expect(result.isLocked).toBe(false);
    expect(result.displayX).toBe(250);
  });

  it('skips data-magnet-off elements', () => {
    const t = makeTarget(200, 200, 300, 240);
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-magnet-off', '');
    wrapper.appendChild(t.el);
    document.body.appendChild(wrapper);
    // cursor inside button but element is data-magnet-off → no snap
    const result = magnet.update(250, 220, [t], CFG, false);
    expect(result.isLocked).toBe(false);
    document.body.removeChild(wrapper);
  });

  it('reset() releases lock and allows re-lock', () => {
    magnet.update(250, 220, targets, CFG, false);
    magnet.reset();
    const result = magnet.update(250, 220, targets, CFG, false);
    // After reset, next update can re-lock
    expect(result.isLocked).toBe(true);
  });
});
