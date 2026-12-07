import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  magnetRegistryDispose,
  magnetRegistryInit,
  magnetRegistryTargets,
} from '../magnetRegistry';

describe('magnetRegistry', () => {
  afterEach(() => {
    magnetRegistryDispose();
    vi.restoreAllMocks();
  });

  it('refreshes cached target bounds when a pointer interaction ends', () => {
    const target = document.createElement('button');
    target.classList.add('gesture-hoverable');
    document.body.append(target);

    let left = 20;
    vi.spyOn(target, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(left, 10, 30, 20),
    );

    try {
      magnetRegistryInit();
      expect(magnetRegistryTargets()[0]?.rect.left).toBe(20);

      left = 80;
      window.dispatchEvent(new Event('pointerup'));

      expect(magnetRegistryTargets()[0]?.rect.left).toBe(80);
    } finally {
      target.remove();
    }
  });
});
