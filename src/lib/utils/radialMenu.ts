// src/lib/utils/radialMenu.ts
import type { MenuItem } from '$lib/types';

export type RadialMenuPlacement =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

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
  direction: RadialMenuPlacement = 'up',
): string[] {
  const count = items.length;
  if (count <= 0) return [];

  const step = (endAngle - startAngle) / (count + 1);
  return items.map((_: MenuItem, i: number) => {
    const rawAngle = startAngle + step * (i + 1);
    const angle = (rawAngle * Math.PI) / 180;
    let x: number;
    let y: number;

    switch (direction) {
      case 'down':
      case 'top':
        x = radius * Math.sin(angle);
        y = radius * Math.cos(angle);
        break;
      case 'left':
        x = -radius * Math.cos(angle);
        y = radius * Math.sin(angle);
        break;
      case 'right':
        x = radius * Math.cos(angle);
        y = radius * Math.sin(angle);
        break;
      case 'bottom':
      case 'up':
        x = radius * Math.sin(angle);
        y = -radius * Math.cos(angle);
        break;
      case 'top-left':
      case 'top-right':
      case 'bottom-left':
      case 'bottom-right': {
        const cornerStartAngle = {
          'top-left': 0,
          'top-right': 90,
          'bottom-right': 180,
          'bottom-left': 270,
        }[direction];
        const cornerAngle = cornerStartAngle + (count > 1 ? (i * 90) / (count - 1) : 45);
        const cornerRadius = Math.max(radius + 24, 90);
        const cornerRadians = (cornerAngle * Math.PI) / 180;
        x = cornerRadius * Math.cos(cornerRadians);
        y = cornerRadius * Math.sin(cornerRadians);
        break;
      }
      default:
        x = radius * Math.sin(angle);
        y = -radius * Math.cos(angle);
        break;
    }
    return `translate(${x}px, ${y}px)`;
  });
}
