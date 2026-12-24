// src/lib/components/dock/hooks/useDockDrag.svelte.ts
import { untrack } from 'svelte';
import {
  clampDockPositionToViewport,
  getValidDockDragBounds,
  type DockDragMargins,
} from '$lib/utils/dockDragBounds';
import { uiState } from '$lib/stores/uiStore.svelte';
import { createDockDragEvents } from '../utils/dockDragEvents';

const DRAG_THRESHOLD_PX = 5;

// Covers the initial 75px submenu radius; radial items extend above and beside the hub.
const SUBMENU_EDGE_MARGIN: DockDragMargins = {
  top: 60,
  right: 60,
  bottom: 0,
  left: 60,
};

interface DockDragOptions {
  dragSurface?: () => HTMLElement | null;
  boundsElement?: () => HTMLElement | null;
  margins?: () => DockDragMargins | undefined;
}

export function useDockDrag(
  starEl: () => HTMLElement | null,
  dockEl: () => HTMLElement | null,
  options?: DockDragOptions,
) {
  let isDragging = $state(false);
  let isPending = false;
  let suppressNextClick = false;
  let clickSuppressionTimer: ReturnType<typeof setTimeout> | null = null;
  let startX = 0,
    startY = 0;
  let startPointerX = 0,
    startPointerY = 0;
  let minX = 0,
    maxX = 0,
    minY = 0,
    maxY = 0;
  let pointerId: number | null = null;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let rafId: number | null = null;

  let currentX = $derived(uiState.dockPosition.x);
  let currentY = $derived(uiState.dockPosition.y);

  function getDragSurface() {
    return options?.dragSurface?.() ?? starEl();
  }

  function getBoundsElement() {
    return options?.boundsElement?.() ?? starEl();
  }

  function getBoundsMargins() {
    return options?.margins?.() ?? SUBMENU_EDGE_MARGIN;
  }

  function clearClickSuppression() {
    suppressNextClick = false;
    if (clickSuppressionTimer) {
      clearTimeout(clickSuppressionTimer);
      clickSuppressionTimer = null;
    }
  }

  function updateBounds(positionX: number, positionY: number) {
    const boundsElement = getBoundsElement();
    if (!boundsElement) return;
    const bounds = getValidDockDragBounds(boundsElement, positionX, positionY, getBoundsMargins());
    if (!bounds) return;
    minX = bounds.minX;
    maxX = bounds.maxX;
    minY = bounds.minY;
    maxY = bounds.maxY;
  }

  function onPointerStart(e: PointerEvent): boolean {
    const star = starEl();
    const dock = dockEl();

    if (e.button !== 0 || !star || !dock) return false;
    clearClickSuppression();
    const isHubTarget = e.target instanceof Node && star.contains(e.target);
    if (!isHubTarget) {
      const boundsElement = getBoundsElement();
      const rect = boundsElement?.getBoundingClientRect();
      if (
        !rect ||
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        return false;
      }
    }
    isPending = true;
    startPointerX = e.clientX;
    startPointerY = e.clientY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    pointerId = e.pointerId;
    startX = currentX;
    startY = currentY;
    updateBounds(startX, startY);
    return true;
  }

  function beginDrag(e: PointerEvent) {
    const star = starEl();
    const dock = dockEl();
    if (!isPending || !star || !dock) return;
    isPending = false;
    isDragging = true;
    suppressNextClick = true;
    e.preventDefault();
    try {
      star.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic gesture pointer ids cannot be captured by the browser.
    }
    star.style.cursor = 'grabbing';
    dock.style.transition = 'none';
  }

  function onPointerMove(e: PointerEvent) {
    const dock = dockEl();
    if (!dock) return;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    if (isPending) {
      if (Math.hypot(e.clientX - startPointerX, e.clientY - startPointerY) < DRAG_THRESHOLD_PX) {
        return;
      }
      beginDrag(e);
    }
    if (!isDragging) return;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      const dx = e.clientX - startPointerX;
      const dy = e.clientY - startPointerY;
      let newX = startX + dx;
      let newY = startY + dy;
      newX = Math.max(minX, Math.min(newX, maxX));
      newY = Math.max(minY, Math.min(newY, maxY));
      dock.style.transform = `translate(${newX}px, ${newY}px)`;
      rafId = null;
    });
  }

  function endDrag(e?: PointerEvent | MouseEvent) {
    const star = starEl();
    const dock = dockEl();
    if (isPending) {
      isPending = false;
      pointerId = null;
      return;
    }
    if (!isDragging) return;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    const pointerX = e?.clientX ?? lastPointerX;
    const pointerY = e?.clientY ?? lastPointerY;
    const dx = pointerX - startPointerX;
    const dy = pointerY - startPointerY;
    let newX = startX + dx;
    let newY = startY + dy;
    newX = Math.max(minX, Math.min(newX, maxX));
    newY = Math.max(minY, Math.min(newY, maxY));
    if (dock) {
      dock.style.transform = `translate(${newX}px, ${newY}px)`;
      uiState.setDockPosition(newX, newY);
      dock.style.transition = '';
    }
    isDragging = false;
    if (star) star.style.cursor = '';
    if (suppressNextClick) {
      clickSuppressionTimer = setTimeout(clearClickSuppression, 0);
    }
    try {
      if (star && pointerId !== null && star.hasPointerCapture(pointerId)) {
        star.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore synthetic pointer id issues
    }
    pointerId = null;
    startPointerX = 0;
    startPointerY = 0;
    startX = 0;
    startY = 0;
    lastPointerX = 0;
    lastPointerY = 0;
    minX = 0;
    maxX = 0;
    minY = 0;
    maxY = 0;
  }

  $effect(() => {
    const surface = getDragSurface();
    if (!surface) return;
    const dragEvents = createDockDragEvents(surface, {
      onStart: onPointerStart,
      onMove: onPointerMove,
      onEnd: endDrag,
    });
    const onClickCapture = (event: MouseEvent) => {
      if (!suppressNextClick) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      clearClickSuppression();
    };
    surface.addEventListener('click', onClickCapture, true);
    return () => {
      surface.removeEventListener('click', onClickCapture, true);
      dragEvents.destroy();
      clearClickSuppression();
    };
  });

  $effect(() => {
    const dock = dockEl();
    if (dock && !isDragging) {
      dock.style.transform = `translate(${currentX}px, ${currentY}px)`;
    }
  });

  $effect(() => {
    const boundsElement = getBoundsElement();
    if (!boundsElement) return;
    untrack(() => {
      const position = { x: currentX, y: currentY };
      const clamped = clampDockPositionToViewport(
        boundsElement,
        position.x,
        position.y,
        getBoundsMargins(),
      );
      if (clamped && (clamped.x !== position.x || clamped.y !== position.y)) {
        uiState.setDockPosition(clamped.x, clamped.y);
      }
    });
    const handleResize = () => {
      const storedPosition = untrack(() => ({ ...uiState.dockPosition }));
      const positionX = isDragging ? startX + lastPointerX - startPointerX : storedPosition.x;
      const positionY = isDragging ? startY + lastPointerY - startPointerY : storedPosition.y;
      const dock = dockEl();
      if (isDragging) {
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = null;
        if (dock) dock.style.transform = `translate(${positionX}px, ${positionY}px)`;
      }
      const bounds = getValidDockDragBounds(
        boundsElement,
        positionX,
        positionY,
        getBoundsMargins(),
      );
      if (!bounds) return;
      minX = bounds.minX;
      maxX = bounds.maxX;
      minY = bounds.minY;
      maxY = bounds.maxY;
      const newX = Math.max(minX, Math.min(positionX, maxX));
      const newY = Math.max(minY, Math.min(positionY, maxY));

      if (isDragging) {
        startX = newX;
        startY = newY;
        startPointerX = lastPointerX;
        startPointerY = lastPointerY;
        if (dock) dock.style.transform = `translate(${newX}px, ${newY}px)`;
      } else if (newX !== currentX || newY !== currentY) {
        uiState.setDockPosition(newX, newY);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  });

  return {
    get isDragging() {
      return isDragging;
    },
    consumeClick() {
      const shouldSuppress = suppressNextClick;
      suppressNextClick = false;
      return shouldSuppress;
    },
  };
}
