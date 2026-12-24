import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import DockBand from '../DockBand.svelte';
import { uiState } from '$lib/stores/uiStore.svelte';
import { getTopBoundary } from '$lib/utils/clampToWorkArea';

let dockElement: HTMLDivElement;

function pointerEvent(type: string, x: number, y: number, pointerId = 41) {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId,
    button: 0,
    clientX: x,
    clientY: y,
  });
}

function renderDockBand() {
  const submenuDelay = {
    handleMouseEnter: vi.fn(),
    handleMouseLeave: vi.fn(),
  };
  const { container } = render(DockBand, {
    props: {
      menuItems: [
        { id: '1', label: '1' },
        { id: '2', label: '2' },
        { id: '3', label: '3' },
        { id: '4', label: '4' },
      ],
      onSubMenuItemActivate: vi.fn(),
      submenuDelay,
      dockElement,
    },
  });
  const band = container.querySelector<HTMLElement>('.dock-band');
  if (!band) throw new Error('Dock band did not render');
  vi.spyOn(band, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 500, 500, 60));
  return { band, container };
}

describe('DockBand drag surface', () => {
  beforeEach(() => {
    uiState.setDockPosition(0, 0);
    dockElement = document.createElement('div');
    document.body.append(dockElement);
  });

  afterEach(() => {
    cleanup();
    dockElement.remove();
    uiState.setDockPosition(0, 0);
    vi.restoreAllMocks();
  });

  it('drags the complete dock from the rows beside the center hub', () => {
    const { band, container } = renderDockBand();
    const leftRow = container.querySelector<HTMLElement>('.left-section');
    if (!leftRow) throw new Error('Dock left row did not render');

    leftRow.dispatchEvent(pointerEvent('pointerdown', 130, 520));
    window.dispatchEvent(pointerEvent('pointermove', 155, 535));
    window.dispatchEvent(pointerEvent('pointerup', 155, 535));

    expect(uiState.dockPosition).toEqual({ x: 25, y: 15 });
    expect(dockElement.style.transform).toBe('translate(25px, 15px)');
    expect(band.hasAttribute('data-draggable')).toBe(true);
  });

  it('clamps the dock band itself inside the viewport when dragged past its edges', () => {
    const { band } = renderDockBand();

    band.dispatchEvent(pointerEvent('pointerdown', 120, 520, 42));
    window.dispatchEvent(pointerEvent('pointermove', 5000, 5000, 42));
    window.dispatchEvent(pointerEvent('pointerup', 5000, 5000, 42));

    expect(uiState.dockPosition.x).toBe(window.innerWidth - 600);
    expect(uiState.dockPosition.y).toBe(window.innerHeight - 560);
  });

  it('keeps all four radial actions below the titlebar when the dock reaches the top', () => {
    const { band, container } = renderDockBand();
    expect(container.querySelectorAll('.circle-btn')).toHaveLength(4);

    band.dispatchEvent(pointerEvent('pointerdown', 120, 520, 44));
    window.dispatchEvent(pointerEvent('pointermove', 120, -5000, 44));
    window.dispatchEvent(pointerEvent('pointerup', 120, -5000, 44));

    expect(uiState.dockPosition.y).toBe(getTopBoundary() + 90 - 500);
  });

  it('keeps a normal dock-button click when the pointer does not drag', () => {
    const { container } = renderDockBand();
    const settingsButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    if (!settingsButton) throw new Error('Settings button did not render');
    const previousSettingsState = uiState.isSettingsOpen;

    settingsButton.dispatchEvent(pointerEvent('pointerdown', 130, 520, 43));
    window.dispatchEvent(pointerEvent('pointerup', 130, 520, 43));
    settingsButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

    expect(uiState.isSettingsOpen).toBe(!previousSettingsState);
    expect(uiState.dockPosition).toEqual({ x: 0, y: 0 });
  });
});
