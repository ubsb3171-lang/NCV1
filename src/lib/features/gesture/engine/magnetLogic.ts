// magnetLogic.ts
// Pure magnet-cursor logic – no DOM access.
// All tunables come from GESTURE_CONFIG.magnet (gestureConfig.ts).

import type { MagnetTarget } from '../utils/magnetRegistry';

export interface MagnetConfig {
  /** Placeholder – tune by hand. Radius (px) within which the cursor snaps to a target. */
  captureRadiusPx: number;
  /** Optional wider capture radius for resize handles. */
  resizeCaptureRadiusPx?: number;
  /** Placeholder – tune by hand. Radius (px) of raw cursor from the locked target's nearest edge before the lock releases. */
  releaseRadiusPx: number;
  /** Whether the magnet feature is enabled at all. */
  enabled: boolean;
}

export interface MagnetState {
  /** Id of the currently locked element, or null. */
  lockedEl: HTMLElement | null;
  /** Display cursor position (may differ from raw). */
  displayX: number;
  displayY: number;
  /** True while a target is locked. */
  isLocked: boolean;
}

export class MagnetLogic {
  private lockedEl: HTMLElement | null = null;
  private lockedRect: DOMRect | null = null;

  /**
   * Update magnet state for one frame.
   *
   * @param rawX         Raw cursor X in screen pixels.
   * @param rawY         Raw cursor Y in screen pixels.
   * @param targets      Cached targets from magnetRegistry.
   * @param cfg          Magnet config block.
   * @param frozen       When true (drag active, mouse active, etc.) – hold current lock without updating capture; display = raw.
   * @returns            New magnet state.
   */
  update(
    rawX: number,
    rawY: number,
    targets: readonly MagnetTarget[],
    cfg: MagnetConfig,
    frozen: boolean,
  ): MagnetState {
    if (!cfg.enabled) {
      this.lockedEl = null;
      this.lockedRect = null;
      return { lockedEl: null, displayX: rawX, displayY: rawY, isLocked: false };
    }

    if (frozen) {
      // Drop lock if frozen (drag started) but keep display = raw so drag moves freely.
      this.lockedEl = null;
      this.lockedRect = null;
      return { lockedEl: null, displayX: rawX, displayY: rawY, isLocked: false };
    }

    // ── Release check ──────────────────────────────────────
    // Release uses edge-distance (distToRect) for hysteresis: once locked the
    // cursor must move clearly outside the button's bounding box + releaseRadiusPx
    // before the lock drops.  This is wider than the captureRadiusPx zone.
    if (this.lockedEl !== null && this.lockedRect !== null) {
      const nearestDist = distToRect(rawX, rawY, this.lockedRect);
      if (nearestDist > cfg.releaseRadiusPx) {
        this.lockedEl = null;
        this.lockedRect = null;
      }
    }

    // ── Capture check ──────────────────────────────────────
    // Capture uses edge-distance (distToRect): the cursor must actually enter
    // (or nearly enter) the button's bounding box before snapping.
    // Resize handles use a wider fringe so their narrow hit areas are easier to catch.
    if (this.lockedEl === null) {
      let bestDist = Infinity;
      let bestTarget: MagnetTarget | null = null;

      for (const t of targets) {
        // Gap: skip data-magnet-off elements
        if (t.el.closest('[data-magnet-off]')) continue;
        const captureRadius = t.el.matches('[data-resize-handle]')
          ? (cfg.resizeCaptureRadiusPx ?? cfg.captureRadiusPx)
          : cfg.captureRadiusPx;
        const d = distToRect(rawX, rawY, t.rect);
        if (d < captureRadius && d < bestDist) {
          bestDist = d;
          bestTarget = t;
        }
      }

      if (bestTarget) {
        this.lockedEl = bestTarget.el;
        this.lockedRect = bestTarget.rect;
      }
    }

    // ── Compute display position ───────────────────────────
    if (this.lockedEl !== null && this.lockedRect !== null) {
      const cx = (this.lockedRect.left + this.lockedRect.right) / 2;
      const cy = (this.lockedRect.top + this.lockedRect.bottom) / 2;
      return {
        lockedEl: this.lockedEl,
        displayX: Math.round(cx),
        displayY: Math.round(cy),
        isLocked: true,
      };
    }

    return { lockedEl: null, displayX: rawX, displayY: rawY, isLocked: false };
  }

  /** Force-release the lock (e.g. on gesture stop). */
  reset(): void {
    this.lockedEl = null;
    this.lockedRect = null;
  }
}

/** Returns the distance from point (px, py) to the nearest point on rect. 0 if inside. */
function distToRect(px: number, py: number, rect: DOMRect): number {
  const clampedX = Math.max(rect.left, Math.min(rect.right, px));
  const clampedY = Math.max(rect.top, Math.min(rect.bottom, py));
  return Math.hypot(px - clampedX, py - clampedY);
}

/** Returns the distance from point (px, py) to the CENTER of rect. */
function distToCenter(px: number, py: number, rect: DOMRect): number {
  const cx = (rect.left + rect.right) / 2;
  const cy = (rect.top + rect.bottom) / 2;
  return Math.hypot(px - cx, py - cy);
}
