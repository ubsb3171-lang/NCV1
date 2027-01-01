// src/lib/actions/draggable.ts
import { getTopBoundary } from '$lib/utils/clampToWorkArea';

export function draggable(
  node: HTMLElement,
  options?: {
    onStart?: () => void;
    onMove?: (x: number, y: number) => void;
    onEnd?: (x: number, y: number, e?: PointerEvent) => void;
    bounds?: { minX: number; maxX: number; minY: number; maxY: number };
    /**
     * CSS selector for the drag handle element.
     * When set, only that element initiates drag (commits immediately on pointerdown).
     * When omitted, the entire node is draggable but uses a movement threshold
     * to avoid accidental drags from clicks inside the card.
     */
    handle?: string;
    /**
     * Minimum pointer movement in px before a full-card drag commits.
     * Only used when `handle` is not set. Default: 5.
     */
    threshold?: number;
  },
) {
  if (!options) {
    return { destroy() {} };
  }

  let startX = 0,
    startY = 0;
  let currentX = 0,
    currentY = 0;
  let fistGrabGeometry: { offsetX: number; offsetY: number; width: number; height: number } | null =
    null;
  let isDragging = false;
  let activePointerId: number | null = null;
  /** True after pointerdown but before the movement threshold is crossed (no-handle mode). */
  let isPending = false;
  let rafId: number | null = null;

  function getCurrentTransform() {
    const transform = node.style.transform;
    if (!transform || transform === 'none') return { x: 0, y: 0 };
    const match = transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
    return match ? { x: parseFloat(match[1]), y: parseFloat(match[2]) } : { x: 0, y: 0 };
  }

  function measureFistGrabGeometry() {
    const current = getCurrentTransform();
    const rect = node.getBoundingClientRect();
    return {
      offsetX: rect.left - current.x,
      offsetY: rect.top - current.y,
      width: rect.width,
      height: rect.height,
    };
  }

  /**
   * Commits to dragging: records current transform, calls onStart, re-applies
   * transform to cancel any Svelte $effect overwrite, and adds the dragging class.
   *
   * `downX / downY` are the pointer coords at the moment we commit — they become
   * the reference point for delta calculation in onPointerMove.
   */
  function commitDrag(downX: number, downY: number) {
    startX = downX;
    startY = downY;

    // Capture visual position BEFORE onStart so any reactive effect triggered
    // inside onStart (e.g. undockWindow → isDocked → $effect) cannot overwrite it.
    const pos = getCurrentTransform();
    currentX = pos.x;
    currentY = pos.y;
    options?.onStart?.();

    // Re-apply after onStart to undo any Svelte $effect that ran during the call.
    // (The style: directive fix already prevents the z-index → transform race,
    //  but this is kept as a belt-and-suspenders guard.)
    setTransform(currentX, currentY);

    isDragging = true;
    isPending = false;
    node.classList.add('dragging');
    fistGrabGeometry = node.dataset.fistGrabbed === 'true' ? measureFistGrabGeometry() : null;
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    if (activePointerId !== null) return;
    const target = e.target;
    if (
      e.pointerType === 'mouse' &&
      target instanceof Element &&
      window.getComputedStyle(target).cursor === 'text'
    ) {
      return;
    }
    const resizeHandle = target instanceof Element ? target.closest('[data-resize-handle]') : null;
    if (
      e.pointerType !== 'gesture' &&
      e.pointerType !== 'gesture-grab' &&
      resizeHandle &&
      node.contains(resizeHandle)
    ) {
      return;
    }

    if (options?.handle) {
      // ── Handle mode ──────────────────────────────────────────────────────────
      // Only the designated element starts the drag; commit immediately so the
      // drag feels snappy (no dead-zone) on an intentional grab target.
      const handleEls = Array.from(node.querySelectorAll(options.handle));
      const isHandle = handleEls.some((el) => el.contains(e.target as Node));
      if (!isHandle) return;

      e.preventDefault();
      activePointerId = e.pointerId;
      commitDrag(e.clientX, e.clientY);
    } else {
      // ── Full-card mode ───────────────────────────────────────────────────────
      // Enter a "pending" state.  We do NOT preventDefault here so normal
      // browser behaviour (text selection, scroll) still works for small moves.
      // The drag only commits once the pointer crosses the movement threshold.
      startX = e.clientX;
      startY = e.clientY;
      activePointerId = e.pointerId;
      isPending = true;
    }
  }

  function applyBounds(x: number, y: number): { x: number; y: number } {
    if (fistGrabGeometry) {
      const minX = -fistGrabGeometry.offsetX;
      const minY = -fistGrabGeometry.offsetY;
      const maxX = Math.max(
        minX,
        window.innerWidth - fistGrabGeometry.width - fistGrabGeometry.offsetX,
      );
      const maxY = Math.max(
        minY,
        window.innerHeight - fistGrabGeometry.height - fistGrabGeometry.offsetY,
      );
      return {
        x: Math.max(minX, Math.min(x, maxX)),
        y: Math.max(minY, Math.min(y, maxY)),
      };
    }

    if (!options?.bounds) return { x, y };
    const effectiveMinY = Math.max(options.bounds.minY ?? 0, getTopBoundary());
    const maxX = options.bounds.maxX;
    const maxY = options.bounds.maxY;
    return {
      x: Math.max(options.bounds.minX, Math.min(x, maxX)),
      y: Math.max(effectiveMinY, Math.min(y, maxY)),
    };
  }

  function setTransform(x: number, y: number) {
    const scale = node.dataset.scale || 1;
    node.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  }

  function onPointerMove(e: PointerEvent) {
    if (activePointerId !== e.pointerId) return;
    if (isPending) {
      // Check if the pointer has moved far enough to commit to a drag.
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const threshold = options?.threshold ?? 5;

      if (dist >= threshold) {
        // Threshold crossed: now we own this gesture.
        // Prevent text-selection / scroll that may have started in the dead-zone.
        e.preventDefault();
        // Commit using the ORIGINAL down coordinates so the delta stays correct.
        commitDrag(startX, startY);
        // Fall through to the isDragging block below to process this move event.
      } else {
        return; // Still in dead-zone — let the browser handle it.
      }
    }

    if (!isDragging) return;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      const { x, y } = applyBounds(
        currentX + (e.clientX - startX),
        currentY + (e.clientY - startY),
      );
      setTransform(x, y);
      options?.onMove?.(x, y);
      rafId = null;
    });
  }

  function onPointerUp(e: PointerEvent) {
    if (activePointerId !== e.pointerId) return;
    if (isPending) {
      // Pointer went down and up without crossing threshold — it was a click.
      isPending = false;
      activePointerId = null;
      fistGrabGeometry = null;
      return;
    }
    if (!isDragging) return;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }

    if (node.dataset.fistGrabbed === 'true') {
      fistGrabGeometry = measureFistGrabGeometry();
    }
    const { x, y } = applyBounds(currentX + (e.clientX - startX), currentY + (e.clientY - startY));
    setTransform(x, y);
    if (!fistGrabGeometry) clampCurrentPosition(node);
    const finalPosition = getCurrentTransform();
    options?.onMove?.(finalPosition.x, finalPosition.y);
    options?.onEnd?.(finalPosition.x, finalPosition.y, e);
    node.classList.remove('dragging');
    isDragging = false;
    activePointerId = null;
    fistGrabGeometry = null;
  }

  // Window-level move/up listeners track fast drags where cursor leaves the node.
  // They are no-ops when both isPending and isDragging are false.
  node.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  return {
    update(newOptions: typeof options) {
      options = newOptions;
    },
    destroy() {
      node.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}

/** Re-reads the current transform of a node, re-clamps it, and re-applies it. */
function clampCurrentPosition(node: HTMLElement): void {
  const transform = node.style.transform;
  if (!transform || transform === 'none') return;
  const match = transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
  if (!match) return;
  let tx = parseFloat(match[1]);
  let ty = Math.max(getTopBoundary(), parseFloat(match[2]));
  const scaleMatch = transform.match(/scale\(([\d.]+)\)/);
  const scale = scaleMatch ? scaleMatch[1] : node.dataset.scale || 1;
  node.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
}

export function clampNodePosition(node: HTMLElement): void {
  clampCurrentPosition(node);
}

export function clampAllDraggables(): void {
  document.querySelectorAll<HTMLElement>('[data-draggable]').forEach(clampNodePosition);
}
