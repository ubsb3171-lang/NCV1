// src/lib/actions/__tests__/draggable.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { draggable } from '../draggable';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getTranslate(el: HTMLElement): { x: number; y: number } | null {
  const match = el.style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
  if (!match) return null;
  return { x: parseFloat(match[1]), y: parseFloat(match[2]) };
}

function pointerdown(el: HTMLElement, x: number, y: number, pointerId = 1, pointerType = 'mouse') {
  el.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      button: 0,
      clientX: x,
      clientY: y,
      pointerId,
      pointerType,
    }),
  );
}

function pointermove(x: number, y: number, pointerId = 1) {
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId }));
}

function pointerup(x: number, y: number, pointerId = 1) {
  window.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y, pointerId }));
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('draggable – titlebar clamp', () => {
  beforeEach(() => {
    document.documentElement.style.setProperty('--titlebar-height', '32px');
    // Make requestAnimationFrame synchronous so the rAF callback inside
    // onPointerMove runs immediately in test.
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty('--titlebar-height');
  });

  // -------------------------------------------------------------------------
  // Test 1 – clamp on pointermove (with bounds)
  // -------------------------------------------------------------------------
  it('clamps translateY to titlebar height when dragging above it (with bounds)', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    // Start drag at y=100 (element translateY is also 100 so visual top≈100)
    pointerdown(el, 50, 100);
    // Move pointer to y=10 — well above the 32px titlebar
    pointermove(50, 10);

    const pos = getTranslate(el);
    expect(pos).not.toBeNull();
    // dy = 10 - 100 = -90; newY = 100 + (-90) = 10 — but clamped to max(minY=0, getTopBoundary()=32) => 32
    expect(pos!.y).toBeGreaterThanOrEqual(32);

    action.destroy();
    el.remove();
  });

  // -------------------------------------------------------------------------
  // Test 2 – clamp on pointerup (clampCurrentPosition, no bounds required)
  // -------------------------------------------------------------------------
  it('clamps translateY on pointerup via clampCurrentPosition', () => {
    const el = document.createElement('div');
    // Start the element at translateY=100
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);

    // No bounds — clamp only fires through clampCurrentPosition on pointerup
    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(el, 50, 100);
    // Move to above titlebar
    pointermove(50, 5);
    // Release
    pointerup(50, 5);

    const pos = getTranslate(el);
    expect(pos).not.toBeNull();
    // After pointerup, clampCurrentPosition re-applies the titlebar clamp
    expect(pos!.y).toBeGreaterThanOrEqual(32);

    action.destroy();
    el.remove();
  });

  // -------------------------------------------------------------------------
  // Test 3 – No position jump when dragging resumes after being clamped
  // -------------------------------------------------------------------------
  it('does not jump when resuming drag after clamp pushes the element back', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 60px, 0)';
    document.body.appendChild(el);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    // Phase 1: drag up and clamp
    pointerdown(el, 50, 60);
    pointermove(50, 10); // moves to y=10, clamped to 32

    const afterClamp = getTranslate(el);
    expect(afterClamp).not.toBeNull();
    expect(afterClamp!.y).toBe(32);

    pointerup(50, 10);

    // Phase 2: start a new drag from the clamped position (element is now at y=32)
    pointerdown(el, 50, 32);
    // Move down by 20px — should NOT jump; newY should be ~52 (32 offset + 20 delta)
    pointermove(50, 52);

    const afterResume = getTranslate(el);
    expect(afterResume).not.toBeNull();
    // Should be around 52, definitely not a huge jump (< 200 from expected)
    expect(afterResume!.y).toBeGreaterThan(40);
    expect(afterResume!.y).toBeLessThan(120);

    action.destroy();
    el.remove();
  });

  // -------------------------------------------------------------------------
  // Test 4 – getTopBoundary respects the CSS variable value
  // -------------------------------------------------------------------------
  it('uses the actual --titlebar-height CSS variable for the boundary', () => {
    // Override to 48px
    document.documentElement.style.setProperty('--titlebar-height', '48px');

    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(el, 50, 100);
    pointermove(50, 10); // move to y=10, should be clamped to 48

    const pos = getTranslate(el);
    expect(pos).not.toBeNull();
    expect(pos!.y).toBeGreaterThanOrEqual(48);

    action.destroy();
    el.remove();
  });

  // -------------------------------------------------------------------------
  // Test 5 – Element dragged below titlebar is not clamped
  // -------------------------------------------------------------------------
  it('does not clamp translateY when element is below titlebar', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 50px, 0)';
    document.body.appendChild(el);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(el, 50, 50);
    // Move down — stays at or below 90, well clear of titlebar
    pointermove(50, 90);

    const pos = getTranslate(el);
    expect(pos).not.toBeNull();
    // delta = 40, newY = 50+40=90 — no clamp needed
    expect(pos!.y).toBe(90);

    action.destroy();
    el.remove();
  });

  // -------------------------------------------------------------------------
  // Test 6 – onEnd callback receives clamped coordinates
  // -------------------------------------------------------------------------
  it('calls onEnd with final (clamped) coordinates', () => {
    const onEnd = vi.fn();
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
      onEnd,
    });

    pointerdown(el, 50, 100);
    // Move above titlebar
    pointermove(50, 5);
    pointerup(50, 5);

    expect(onEnd).toHaveBeenCalledOnce();
    const [, y] = onEnd.mock.calls[0];
    // y must be clamped to >= 32
    expect(y).toBeGreaterThanOrEqual(32);

    action.destroy();
    el.remove();
  });

  // -------------------------------------------------------------------------
  // Test 7 – No drag starts on button click
  // -------------------------------------------------------------------------
  it('does not move the card for a button press with no pointer movement', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);

    const btn = document.createElement('button');
    el.appendChild(btn);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(btn, 50, 100);
    pointerup(50, 100);

    expect(getTranslate(el)?.y).toBe(100);

    action.destroy();
    btn.remove();
    el.remove();
  });

  it('allows mouse dragging from a button or data-no-drag area after the threshold', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);
    const noDragArea = document.createElement('div');
    noDragArea.dataset.noDrag = '';
    const button = document.createElement('button');
    noDragArea.appendChild(button);
    el.appendChild(noDragArea);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(button, 50, 100);
    pointermove(70, 100);

    expect(getTranslate(el)?.x).toBe(20);

    pointerup(70, 100);
    action.destroy();
    el.remove();
  });

  it('allows gesture dragging from an otherwise interactive area', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);
    const content = document.createElement('div');
    content.dataset.noDrag = '';
    const button = document.createElement('button');
    content.appendChild(button);
    el.appendChild(content);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(button, 50, 100, 1, 'gesture');
    pointermove(70, 100);

    expect(getTranslate(el)?.x).toBe(20);

    pointerup(70, 100);
    action.destroy();
    el.remove();
  });

  it('keeps mouse text selection separate from card dragging without changing gesture drag', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);
    const text = document.createElement('span');
    text.style.cursor = 'text';
    el.appendChild(text);
    const onStart = vi.fn();

    const action = draggable(el, { onStart });

    pointerdown(text, 50, 100, 1, 'mouse');
    pointermove(70, 100, 1);
    expect(onStart).not.toHaveBeenCalled();
    expect(getTranslate(el)?.x).toBe(0);

    pointerdown(text, 50, 100, 2, 'gesture');
    pointermove(70, 100, 2);
    expect(onStart).toHaveBeenCalledOnce();
    expect(getTranslate(el)?.x).toBe(20);

    pointerup(70, 100, 2);
    action.destroy();
    el.remove();
  });

  it('does not start dragging from a resize handle', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 100px, 0)';
    document.body.appendChild(el);
    const handle = document.createElement('button');
    handle.dataset.resizeHandle = 'e';
    el.appendChild(handle);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(handle, 50, 100);
    pointermove(70, 100);

    expect(getTranslate(el)?.x).toBe(0);

    pointerup(70, 100);
    pointerdown(handle, 50, 100, 1, 'gesture');
    pointermove(70, 100);
    expect(getTranslate(el)?.x).toBe(20);

    pointerup(70, 100);
    pointerdown(handle, 70, 100, 1, 'gesture-grab');
    pointermove(90, 100);
    expect(getTranslate(el)?.x).toBe(40);

    pointerup(90, 100);
    action.destroy();
    el.remove();
  });

  it('uses the restored element size to clamp a fist grab at the viewport edge', () => {
    const el = document.createElement('div');
    el.dataset.fistGrabbed = 'true';
    el.style.width = '110px';
    el.style.height = '55px';
    el.style.transform = 'translate3d(800px, 100px, 0)';
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
      const position = getTranslate(el);
      return new DOMRect(
        position?.x ?? 0,
        position?.y ?? 0,
        Number.parseFloat(el.style.width),
        Number.parseFloat(el.style.height),
      );
    });
    document.body.appendChild(el);

    const action = draggable(el, {
      bounds: {
        minX: 0,
        maxX: window.innerWidth - 200,
        minY: 0,
        maxY: window.innerHeight - 100,
      },
    });

    pointerdown(el, 800, 100);
    pointermove(1000, 100);
    expect(getTranslate(el)?.x).toBe(window.innerWidth - 110);

    el.style.width = '200px';
    el.style.height = '100px';
    pointerup(1000, 100);
    expect(getTranslate(el)?.x).toBe(window.innerWidth - 200);

    action.destroy();
    el.remove();
  });

  it('lets a fist-grabbed small element reach all viewport edges', () => {
    function createGrabbedElement() {
      const el = document.createElement('div');
      el.dataset.fistGrabbed = 'true';
      el.style.width = '110px';
      el.style.height = '55px';
      el.style.transform = 'translate3d(100px, 100px, 0)';
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
        const position = getTranslate(el);
        return new DOMRect(
          position?.x ?? 0,
          position?.y ?? 0,
          Number.parseFloat(el.style.width),
          Number.parseFloat(el.style.height),
        );
      });
      document.body.append(el);
      return el;
    }

    const bounds = {
      minX: 100,
      maxX: window.innerWidth - 200,
      minY: 32,
      maxY: window.innerHeight - 100,
    };
    const topLeft = createGrabbedElement();
    const topLeftAction = draggable(topLeft, { bounds });
    pointerdown(topLeft, 100, 100, 11);
    pointermove(-100, -100, 11);
    expect(getTranslate(topLeft)).toEqual({ x: 0, y: 0 });
    pointerup(-100, -100, 11);
    expect(getTranslate(topLeft)?.y).toBe(0);
    topLeftAction.destroy();
    topLeft.remove();

    const bottomRight = createGrabbedElement();
    const bottomRightAction = draggable(bottomRight, { bounds });
    pointerdown(bottomRight, 100, 100, 12);
    pointermove(5000, 5000, 12);
    expect(getTranslate(bottomRight)).toEqual({
      x: window.innerWidth - 110,
      y: window.innerHeight - 55,
    });
    pointerup(5000, 5000, 12);
    expect(getTranslate(bottomRight)?.y).toBe(window.innerHeight - 55);
    bottomRightAction.destroy();
    bottomRight.remove();
  });

  it('keeps a fist-grabbed element stable at the viewport edge when layout measurements lag', () => {
    const el = document.createElement('div');
    el.dataset.fistGrabbed = 'true';
    el.style.transform = `translate3d(100px, ${window.innerHeight - 110}px, 0)`;
    let rectReads = 0;
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
      const { x, y } = getTranslate(el)!;
      const offsetY = rectReads === 0 ? 0 : rectReads % 2 === 1 ? 50 : -50;
      rectReads += 1;
      return new DOMRect(x, y + offsetY, 100, 100);
    });
    document.body.append(el);
    const action = draggable(el, {});
    const initialY = getTranslate(el)!.y;

    pointerdown(el, 100, 100, 24, 'gesture-grab');
    pointermove(110, 110, 24);
    const positions = [getTranslate(el)!.y];
    for (let frame = 0; frame < 10; frame += 1) {
      pointermove(110, 110, 24);
      positions.push(getTranslate(el)!.y);
    }

    expect(new Set(positions).size).toBe(1);
    expect(positions[0]).toBeGreaterThan(initialY);
    expect(positions[0] + 100).toBeLessThanOrEqual(window.innerHeight);

    pointerup(110, 110, 24);
    action.destroy();
    el.remove();
  });

  it('keeps the rendered Y stable for ten seconds of identical pointer input', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(20px, 100px, 0)';
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
      const position = getTranslate(el)!;
      return new DOMRect(position.x, position.y, 100, 100);
    });
    document.body.append(el);
    const reportedPositions: number[] = [];
    const action = draggable(el, {
      bounds: { minX: 0, maxX: 500, minY: 32, maxY: 500 },
      onMove: (_x, y) => reportedPositions.push(y),
    });

    pointerdown(el, 100, 100, 21, 'gesture');
    pointermove(110, 110, 21);
    for (let frame = 0; frame < 300; frame += 1) {
      pointermove(110, 110, 21);
    }

    expect(reportedPositions).toHaveLength(301);
    expect(new Set(reportedPositions)).toEqual(new Set([110]));
    expect(el.getBoundingClientRect().top).toBe(110);

    pointerup(110, 110, 21);
    action.destroy();
    el.remove();
  });

  it('limits rendered Y variation to landmark-sized pointer noise', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(20px, 100px, 0)';
    vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
      const position = getTranslate(el)!;
      return new DOMRect(position.x, position.y, 100, 100);
    });
    document.body.append(el);
    const reportedPositions: number[] = [];
    const action = draggable(el, {
      bounds: { minX: 0, maxX: 500, minY: 32, maxY: 500 },
      onMove: (_x, y) => reportedPositions.push(y),
    });

    pointerdown(el, 100, 100, 22, 'gesture');
    pointermove(110, 110, 22);
    for (let frame = 0; frame < 300; frame += 1) {
      pointermove(110, 109 + (frame % 3), 22);
    }

    expect(Math.max(...reportedPositions) - Math.min(...reportedPositions)).toBeLessThanOrEqual(2);
    pointerup(110, 110, 22);
    expect(el.getBoundingClientRect().top).toBe(reportedPositions[reportedPositions.length - 1]);
    action.destroy();
    el.remove();
  });

  it('reports the final clamped DOM position after drag end', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(20px, 100px, 0)';
    const onEnd = vi.fn();
    const action = draggable(el, { onEnd });
    document.body.append(el);

    pointerdown(el, 100, 100, 23, 'gesture');
    pointermove(100, 5, 23);
    pointerup(100, 5, 23);

    expect(getTranslate(el)?.y).toBe(32);
    expect(onEnd).toHaveBeenCalledWith(20, 32, expect.any(PointerEvent));

    action.destroy();
    el.remove();
  });

  // -------------------------------------------------------------------------
  // Test 8 – update() can change bounds and new bounds are respected
  // -------------------------------------------------------------------------
  it('respects updated bounds after action.update() is called', () => {
    const el = document.createElement('div');
    el.style.transform = 'translate3d(0px, 200px, 0)';
    document.body.appendChild(el);

    const action = draggable(el, {
      bounds: { minX: -500, maxX: 500, minY: 100, maxY: 400 },
    });

    // Tighten the lower bound to 150 via update
    action.update!({ bounds: { minX: -500, maxX: 500, minY: 150, maxY: 400 } });

    pointerdown(el, 50, 200);
    pointermove(50, 120); // dy=-80, newY=120 — below new minY=150, so clamp to max(150, 32)=150

    const pos = getTranslate(el);
    expect(pos).not.toBeNull();
    expect(pos!.y).toBeGreaterThanOrEqual(150);

    action.destroy();
    el.remove();
  });

  it('routes concurrent pointer moves only to the drag owned by that pointer', () => {
    const first = document.createElement('div');
    const second = document.createElement('div');
    first.style.transform = 'translate3d(0px, 100px, 0)';
    second.style.transform = 'translate3d(100px, 100px, 0)';
    document.body.append(first, second);

    const firstAction = draggable(first, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });
    const secondAction = draggable(second, {
      bounds: { minX: -500, maxX: 500, minY: 0, maxY: 500 },
    });

    pointerdown(first, 50, 100, 1);
    pointerdown(second, 150, 100, 2);
    pointermove(70, 100, 1);

    expect(getTranslate(first)?.x).toBe(20);
    expect(getTranslate(second)?.x).toBe(100);

    pointermove(180, 100, 2);
    expect(getTranslate(first)?.x).toBe(20);
    expect(getTranslate(second)?.x).toBe(130);

    pointerup(70, 100, 1);
    pointerup(180, 100, 2);
    firstAction.destroy();
    secondAction.destroy();
    first.remove();
    second.remove();
  });
});
