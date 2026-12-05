// targetAssist.ts
// Phase 3 Gesture Architecture – Magnetic cursor pull toward interactive targets.
//
// Gap 3 fix: was previously an empty file.
//
// This module implements "gravity well" target assistance:
// when the gesture cursor is within `radiusPx` of a .gesture-hoverable
// element, it applies a pull force that scales with proximity, capped
// at `maxPullPx`. This makes small targets much easier to hit without
// sacrificing accuracy on open space movement.

import type { GestureConfig } from '../config/gestureConfig';

export interface TargetAssistResult {
  x: number;
  y: number;
  /** True when the cursor is inside an assist radius (for debug/HUD use). */
  isAssisted: boolean;
}

/**
 * Apply magnetic target assistance to a raw pixel cursor position.
 *
 * @param rawX   Raw cursor X in screen pixels.
 * @param rawY   Raw cursor Y in screen pixels.
 * @param config gestureConfig.targetAssist sub-object.
 * @returns      Adjusted position and assist flag.
 */
export function applyTargetAssist(
  rawX: number,
  rawY: number,
  config: GestureConfig['targetAssist'],
): TargetAssistResult {
  const targets = document.querySelectorAll<HTMLElement>('.gesture-hoverable');

  let closestDist = Infinity;
  let pullX = 0;
  let pullY = 0;

  for (const el of targets) {
    const rect = el.getBoundingClientRect();

    // Use the nearest point on the element rect, not just its center.
    // This makes rectangular buttons feel natural regardless of aspect ratio.
    const clampedX = Math.max(rect.left, Math.min(rect.right, rawX));
    const clampedY = Math.max(rect.top, Math.min(rect.bottom, rawY));

    const dx = clampedX - rawX;
    const dy = clampedY - rawY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < config.radiusPx && dist < closestDist) {
      closestDist = dist;

      // Linear falloff: strength is 0 at radiusPx, config.strength at dist=0
      const normalizedProximity = 1 - dist / config.radiusPx;
      const effectiveStrength = normalizedProximity * config.strength;

      // Cap the absolute pull in pixels
      const pullMagnitude = Math.min(dist * effectiveStrength, config.maxPullPx);

      if (dist > 0) {
        pullX = (dx / dist) * pullMagnitude;
        pullY = (dy / dist) * pullMagnitude;
      }
    }
  }

  const isAssisted = closestDist < config.radiusPx;

  return {
    x: Math.round(rawX + pullX),
    y: Math.round(rawY + pullY),
    isAssisted,
  };
}
