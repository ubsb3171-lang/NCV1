import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSubmenuDelay, dispatchSubmenuHoverTransition } from '../submenuDelay';

describe('submenu hover delay', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function createHoverRegion() {
    let isVisible = false;
    const region = document.createElement('div');
    region.className = 'submenu-hover-region';
    const hub = document.createElement('button');
    const item1 = document.createElement('button');
    const item3 = document.createElement('button');
    const outside = document.createElement('div');
    region.append(hub, item1, item3);

    const delay = createSubmenuDelay(
      () => {
        isVisible = true;
      },
      () => {
        isVisible = false;
      },
      2000,
    );
    region.addEventListener('mouseenter', delay.handleMouseEnter);
    region.addEventListener('mouseleave', delay.handleMouseLeave);

    return {
      delay,
      get isVisible() {
        return isVisible;
      },
      region,
      hub,
      item1,
      item3,
      outside,
    };
  }

  it('opens on the hub and stays open when moving between submenu items', () => {
    vi.useFakeTimers();
    const hover = createHoverRegion();

    dispatchSubmenuHoverTransition(null, hover.hub);
    expect(hover.isVisible).toBe(true);

    dispatchSubmenuHoverTransition(hover.hub, hover.item1);
    dispatchSubmenuHoverTransition(hover.item1, hover.item3);
    vi.advanceTimersByTime(2500);

    expect(hover.isVisible).toBe(true);
    hover.delay.cleanup();
  });

  it('closes exactly after the delay when leaving the whole region', () => {
    vi.useFakeTimers();
    const hover = createHoverRegion();
    dispatchSubmenuHoverTransition(null, hover.hub);
    dispatchSubmenuHoverTransition(hover.hub, hover.item1);
    dispatchSubmenuHoverTransition(hover.item1, hover.outside);

    vi.advanceTimersByTime(1999);
    expect(hover.isVisible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(hover.isVisible).toBe(false);
    hover.delay.cleanup();
  });

  it('cancels the close timer when re-entering the region before it expires', () => {
    vi.useFakeTimers();
    const hover = createHoverRegion();
    dispatchSubmenuHoverTransition(null, hover.hub);
    dispatchSubmenuHoverTransition(hover.hub, hover.outside);
    vi.advanceTimersByTime(1500);
    dispatchSubmenuHoverTransition(hover.outside, hover.item1);
    vi.advanceTimersByTime(2000);

    expect(hover.isVisible).toBe(true);
    hover.delay.cleanup();
  });

  it('cancels the close timer when entering an item again', () => {
    vi.useFakeTimers();
    const hover = createHoverRegion();
    dispatchSubmenuHoverTransition(null, hover.hub);
    dispatchSubmenuHoverTransition(hover.hub, hover.outside);
    vi.advanceTimersByTime(1500);
    dispatchSubmenuHoverTransition(hover.outside, hover.item3);
    vi.advanceTimersByTime(2000);

    expect(hover.isVisible).toBe(true);
    hover.delay.cleanup();
  });
});
