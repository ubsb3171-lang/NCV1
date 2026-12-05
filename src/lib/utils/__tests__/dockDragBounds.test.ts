import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UIStore } from '$lib/stores/uiStore.svelte';
import {
  clampDockPosition,
  clampDockPositionToViewport,
  getDockDragBounds,
  type DockDragMargins,
} from '../dockDragBounds';

const SUBMENU_MARGINS: DockDragMargins = {
  top: 60,
  right: 60,
  bottom: 0,
  left: 60,
};

describe('dock drag bounds', () => {
  beforeEach(() => {
    // Set the CSS variable that getTopBoundary() reads so tests are deterministic.
    document.documentElement.style.setProperty('--titlebar-height', '32px');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.style.removeProperty('--titlebar-height');
  });

  it('keeps the hub and submenu margin inside the viewport', () => {
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 600);
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockReturnValue({
      left: 360,
      right: 440,
      top: 260,
      bottom: 340,
      width: 80,
      height: 80,
      x: 360,
      y: 260,
      toJSON: () => ({}),
    });

    const bounds = getDockDragBounds(star, 0, 0, SUBMENU_MARGINS);
    const clamped = clampDockPosition(
      0,
      0,
      1000,
      -1000,
      bounds.minX,
      bounds.maxX,
      bounds.minY,
      bounds.maxY,
    );

    expect(bounds).toEqual({ minX: -300, maxX: 300, minY: -168, maxY: 260 });
    expect(clamped).toEqual({ x: 300, y: -168 });
  });

  it('skips zero-size or invalid geometry without producing NaN', () => {
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 600);
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 0));

    expect(clampDockPositionToViewport(star, 900, 700, SUBMENU_MARGINS)).toBeNull();
    expect(clampDockPositionToViewport(star, Number.NaN, 0, SUBMENU_MARGINS)).toBeNull();
  });

  it('skips invalid viewports and margins', () => {
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 600);
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockReturnValue(new DOMRect(360, 260, 80, 80));

    vi.stubGlobal('innerWidth', 0);
    expect(clampDockPositionToViewport(star, 0, 0, SUBMENU_MARGINS)).toBeNull();

    vi.stubGlobal('innerWidth', 800);
    expect(
      clampDockPositionToViewport(star, 0, 0, {
        ...SUBMENU_MARGINS,
        top: Number.NaN,
      }),
    ).toBeNull();
  });

  it.each([
    [800, 600],
    [1280, 720],
    [1536, 816],
    [1920, 1080],
  ])('keeps the default dock position at %ix%i', (width, height) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(width / 2 - 41, height - 114, 82, 82),
    );

    expect(clampDockPositionToViewport(star, 0, 0, SUBMENU_MARGINS)).toEqual({ x: 0, y: 0 });
  });

  it('reduces submenu clearance only when the viewport cannot fit the full margins', () => {
    vi.stubGlobal('innerWidth', 100);
    vi.stubGlobal('innerHeight', 100);
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockReturnValue(new DOMRect(9, -14, 82, 82));

    expect(clampDockPositionToViewport(star, 0, 0, SUBMENU_MARGINS)).toEqual({ x: 0, y: 55 });
  });

  it('clamps a dragged hub to the clearance required on each edge', () => {
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 600);
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockReturnValue(new DOMRect(360, 260, 80, 80));
    const bounds = getDockDragBounds(star, 0, 0, SUBMENU_MARGINS);

    expect(
      clampDockPosition(0, 0, -1000, -1000, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY),
    ).toEqual({ x: -300, y: -168 });
    expect(
      clampDockPosition(0, 0, 1000, 1000, bounds.minX, bounds.maxX, bounds.minY, bounds.maxY),
    ).toEqual({ x: 300, y: 260 });
  });

  it('clamps a saved position once and leaves an already-clamped position unchanged', () => {
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 600);
    const store = new UIStore();
    store.setDockPosition(500, 400);
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockImplementation(() => {
      const { x, y } = store.dockPosition;
      return new DOMRect(360 + x, 260 + y, 80, 80);
    });
    const setPosition = vi.spyOn(store, 'setDockPosition');

    const clampSavedPosition = () => {
      const position = store.dockPosition;
      const clamped = clampDockPositionToViewport(star, position.x, position.y, SUBMENU_MARGINS);
      if (clamped && (clamped.x !== position.x || clamped.y !== position.y)) {
        store.setDockPosition(clamped.x, clamped.y);
      }
    };

    clampSavedPosition();
    const clampedPosition = store.dockPosition;
    clampSavedPosition();

    expect(clampedPosition).toEqual({ x: 300, y: 260 });
    expect(store.dockPosition).toBe(clampedPosition);
    expect(setPosition).toHaveBeenCalledOnce();
    expect(Number.isNaN(store.dockPosition.x)).toBe(false);
    expect(Number.isNaN(store.dockPosition.y)).toBe(false);
  });

  it('does not replace dock position when setting equal coordinates', () => {
    const store = new UIStore();
    const currentPosition = store.dockPosition;

    store.setDockPosition(currentPosition.x, currentPosition.y);

    expect(store.dockPosition).toBe(currentPosition);
  });

  it('dock minY stays above the titlebar', () => {
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 600);
    // titlebar height is 32px (set in beforeEach via --titlebar-height)
    const star = document.createElement('div');
    vi.spyOn(star, 'getBoundingClientRect').mockReturnValue(new DOMRect(360, 260, 80, 80));
    const currentY = 0;
    const bounds = getDockDragBounds(star, 0, currentY, SUBMENU_MARGINS);

    // Clamp a position that attempts to go way above the titlebar
    const clampedY = Math.max(bounds.minY, Math.min(-1000, bounds.maxY));

    // The star's screen top after applying the clamped translation.
    // starRect.top is captured at currentY=0; after moving by clampedY the new screen top is:
    // starRect.top + (clampedY - currentY) = 260 + clampedY
    const starScreenTop = 260 + (clampedY - currentY);
    // The submenu margin extends topMargin=60px above the star, so the submenu's top is:
    const submenuTop = starScreenTop - 60;
    expect(submenuTop).toBeGreaterThanOrEqual(32); // must be at or below titlebar bottom
  });
});
