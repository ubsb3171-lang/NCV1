import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import ChatWindowPositionHarness from './ChatWindowPositionHarness.svelte';
import { dockState } from '$lib/features/dock/stores/dockStore.svelte';

function getTransformPosition(node: HTMLElement) {
  const match = node.style.transform.match(
    /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)(?:\s*scale\(([-\d.]+)\))?/,
  );
  if (!match) throw new Error(`Unexpected transform: ${node.style.transform}`);
  return { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3] ?? 1) };
}

function pointerEvent(type: string, x: number, y: number, pointerId = 31) {
  return new PointerEvent(type, {
    bubbles: true,
    button: 0,
    clientX: x,
    clientY: y,
    pointerId,
    pointerType: 'gesture',
  });
}

function renderedWindow() {
  const { container } = render(ChatWindowPositionHarness);
  const node = container.querySelector<HTMLElement>('.chat-window-wrapper');
  if (!node) throw new Error('Chat window did not render');
  vi.spyOn(node, 'getBoundingClientRect').mockImplementation(() => {
    const { x, y } = getTransformPosition(node);
    return new DOMRect(
      x,
      y,
      Number.parseFloat(node.style.width),
      Number.parseFloat(node.style.height),
    );
  });
  return node;
}

describe('ChatWindow position ownership', () => {
  beforeEach(() => {
    dockState.dockedWindows = [];
    dockState.isDockFrameVisible = false;
    document.documentElement.style.setProperty('--titlebar-height', '32px');
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    cleanup();
    dockState.dockedWindows = [];
    dockState.isDockFrameVisible = false;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.style.removeProperty('--titlebar-height');
  });

  it('keeps the rendered DOM Y stable for 300 stationary frames', async () => {
    const node = renderedWindow();
    await tick();
    node.dispatchEvent(pointerEvent('pointerdown', 100, 100));
    window.dispatchEvent(pointerEvent('pointermove', 110, 110));
    await tick();

    const stationaryY = node.getBoundingClientRect().top;
    for (let update = 0; update < 10; update += 1) {
      dockState.dockWindow('SETTINGS');
      await tick();
      expect(node.getBoundingClientRect().top).toBe(stationaryY);
      dockState.undockWindow('SETTINGS');
      await tick();
      expect(node.getBoundingClientRect().top).toBe(stationaryY);
    }
    for (let frame = 0; frame < 300; frame += 1) {
      window.dispatchEvent(pointerEvent('pointermove', 110, 110));
    }
    await tick();

    expect(node.getBoundingClientRect().top).toBe(stationaryY);
    expect(getTransformPosition(node).y).toBe(stationaryY);
    window.dispatchEvent(pointerEvent('pointerup', 110, 110));
    await tick();
    expect(node.getBoundingClientRect().top).toBe(stationaryY);
  });

  it('keeps small pointer noise from producing large rendered Y jumps', async () => {
    const node = renderedWindow();
    await tick();
    node.dispatchEvent(pointerEvent('pointerdown', 100, 100, 32));
    window.dispatchEvent(pointerEvent('pointermove', 110, 110, 32));
    await tick();

    const yPositions: number[] = [];
    for (let frame = 0; frame < 300; frame += 1) {
      window.dispatchEvent(pointerEvent('pointermove', 110, 109 + (frame % 3), 32));
      yPositions.push(node.getBoundingClientRect().top);
    }

    expect(Math.max(...yPositions) - Math.min(...yPositions)).toBeLessThanOrEqual(2);
    window.dispatchEvent(pointerEvent('pointerup', 110, 110, 32));
    await tick();
  });

  it('preserves the final rendered Y when dragging a docked window', async () => {
    const node = renderedWindow();
    dockState.dockWindow('CHAT');
    await tick();

    expect(getTransformPosition(node)).toMatchObject({ x: 20, y: 70, scale: 0.5 });
    node.dispatchEvent(pointerEvent('pointerdown', 20, 70, 33));
    window.dispatchEvent(pointerEvent('pointermove', 30, 80, 33));
    expect(getTransformPosition(node).scale).toBe(1);
    window.dispatchEvent(pointerEvent('pointerup', 30, 80, 33));
    await tick();

    expect(dockState.dockedWindows).not.toContain('CHAT');
    expect(getTransformPosition(node)).toMatchObject({ x: 30, y: 80, scale: 1 });
    expect(node.getBoundingClientRect().top).toBe(80);
  });

  it('does not move the window when tracking input temporarily stops', async () => {
    const node = renderedWindow();
    await tick();
    const initialY = node.getBoundingClientRect().top;
    node.dispatchEvent(pointerEvent('pointerdown', 100, 200, 34));

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(node.getBoundingClientRect().top).toBe(initialY);
    expect(getTransformPosition(node).y).toBe(initialY);
    window.dispatchEvent(pointerEvent('pointerup', 100, 200, 34));
  });
});
