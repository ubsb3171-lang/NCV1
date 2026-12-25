import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { uiState } from '$lib/stores/uiStore.svelte';
import StarDragHandle from '../StarDragHandle.svelte';

let mountedDockElement: HTMLElement | null = null;

function renderHandle(onToggleBar = vi.fn()) {
  const dockElement = document.createElement('div');
  document.body.append(dockElement);
  mountedDockElement = dockElement;
  const { getByRole, container } = render(StarDragHandle, {
    props: {
      isBarHidden: false,
      isSubMenuVisible: false,
      onToggleBar,
      dockElement,
    },
  });
  const surface = container.querySelector<HTMLElement>('.drag-surface')!;
  vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(452, 600, 120, 120));
  return {
    onToggleBar,
    surface,
    hub: getByRole('button', { name: 'AETHER Control Hub' }),
    dockElement,
  };
}

function pointerEvent(type: string, pointerId: number, x: number, y: number) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId,
    button: 0,
    clientX: x,
    clientY: y,
  });
}

describe('StarDragHandle', () => {
  afterEach(() => {
    cleanup();
    mountedDockElement?.remove();
    mountedDockElement = null;
    uiState.setDockPosition(0, 0);
  });

  it('drags the dock from the invisible area outside the outer ring', () => {
    const { surface, onToggleBar } = renderHandle();
    expect(surface.hasAttribute('data-no-fist-shrink')).toBe(true);
    surface.dispatchEvent(pointerEvent('pointerdown', 1, 565, 660));
    window.dispatchEvent(pointerEvent('pointermove', 1, 590, 675));
    window.dispatchEvent(pointerEvent('pointerup', 1, 590, 675));

    expect(uiState.dockPosition).toEqual({ x: 25, y: 15 });
    expect(onToggleBar).not.toHaveBeenCalled();
  });

  it('allows dragging from the center hub without triggering its click action', () => {
    const { hub, onToggleBar } = renderHandle();
    hub.dispatchEvent(pointerEvent('pointerdown', 2, 512, 660));
    window.dispatchEvent(pointerEvent('pointermove', 2, 532, 675));
    window.dispatchEvent(pointerEvent('pointerup', 2, 532, 675));
    hub.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(uiState.dockPosition).toEqual({ x: 20, y: 15 });
    expect(onToggleBar).not.toHaveBeenCalled();
  });

  it('keeps a stationary center-hub click as the toggle action', () => {
    const { hub, onToggleBar } = renderHandle();
    hub.dispatchEvent(pointerEvent('pointerdown', 3, 512, 660));
    window.dispatchEvent(pointerEvent('pointerup', 3, 512, 660));
    hub.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(onToggleBar).toHaveBeenCalledOnce();
    expect(uiState.dockPosition).toEqual({ x: 0, y: 0 });
  });
});
