// src/lib/utils/radialMenu.ts
import type { MenuItem } from '$lib/types';

/**
 * Calculate CSS transform strings for circular/radial menu items.
 * @param items array of menu items
 * @param radius radius of the circle in pixels
 * @param startAngle starting angle in degrees (default -120)
 * @param endAngle ending angle in degrees (default 120)
 */
export function getRadialTransforms(
  items: MenuItem[],
  radius: number,
  startAngle: number = -120,
  endAngle: number = 120,
): string[] {
  const count = items.length;
  if (count <= 0) return [];

  const step = (endAngle - startAngle) / (count + 1);
  return items.map((_: MenuItem, i: number) => {
    const angle = startAngle + step * (i + 1);
    return `rotate(${angle}deg) translateY(-${radius}px) rotate(${-angle}deg)`;
  });
}
