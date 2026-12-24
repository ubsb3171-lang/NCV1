<!-- src/lib/components/chat/ChatWindow.svelte -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import ChatWindowHeader from './ChatWindowHeader.svelte';
  import { draggable } from '$lib/actions/draggable';
  import { CHAT_WINDOW_SIZE } from '$lib/config/constants';
  import { dockState } from '$lib/features/dock/stores/dockStore.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
  import { getTopBoundary } from '$lib/utils/clampToWorkArea';

  let {
    isVisible,
    onClose,
    title = 'NOVA',
    children,
  } = $props<{
    isVisible: boolean;
    onClose: () => void;
    title?: string;
    children: Snippet;
  }>();

  const DEFAULT_Y = 200;
  const DOCK_TOP_CLEARANCE = 96;
  const MIN_WINDOW_WIDTH = CHAT_WINDOW_SIZE.width;
  const MIN_WINDOW_HEIGHT = CHAT_WINDOW_SIZE.height;
  const MAX_WINDOW_WIDTH = 800;
  const MAX_WINDOW_HEIGHT = 900;

  type ResizeDirection = 'n' | 'e' | 's' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
  const RESIZE_HANDLES: { direction: ResizeDirection; label: string }[] = [
    { direction: 'n', label: 'Resize top edge' },
    { direction: 'e', label: 'Resize right edge' },
    { direction: 's', label: 'Resize bottom edge' },
    { direction: 'w', label: 'Resize left edge' },
    { direction: 'ne', label: 'Resize top-right corner' },
    { direction: 'nw', label: 'Resize top-left corner' },
    { direction: 'se', label: 'Resize bottom-right corner' },
    { direction: 'sw', label: 'Resize bottom-left corner' },
  ];

  function getInitialY(): number {
    if (typeof window === 'undefined') return DEFAULT_Y;
    return Math.max(
      getTopBoundary(),
      Math.min(DEFAULT_Y, window.innerHeight - CHAT_WINDOW_SIZE.height - DOCK_TOP_CLEARANCE),
    );
  }

  let x = $state(100);
  let y = $state(getInitialY());
  let size = $state<{ width: number; height: number }>({
    width: CHAT_WINDOW_SIZE.width,
    height: CHAT_WINDOW_SIZE.height,
  });
  let windowEl = $state<HTMLDivElement | null>(null);
  let dragBounds = $state({ minX: 0, maxX: 1000, minY: 0, maxY: 1000 });
  let isFlipped = $state(false);
  let isResizing = $state(false);
  let activeResize: {
    direction: ResizeDirection;
    pointerId: number;
    pointerX: number;
    pointerY: number;
    left: number;
    top: number;
    width: number;
    height: number;
  } | null = null;
  let gestureResizeStart: { width: number; height: number } | null = null;
  // Per-window z-index — bumped on every focus so last-touched is always on top
  let myZ = $state(990);
  // Plain (non-reactive) flag so the transform $effect cannot observe it and
  // therefore never re-runs because of a drag start/end change.
  // We write to it synchronously inside event callbacks, then read it in the effect.
  // Because it is NOT $state, Svelte never tracks it → effect won't re-trigger when
  // it changes, but it WILL see the latest value when the effect runs for other reasons.
  let _isTransformLockedRef = { value: false };

  function bringToFront() {
    myZ = uiState.bumpZ();
  }

  function toggleFlip() {
    isFlipped = !isFlipped;
  }

  let isDocked = $derived(dockState.dockedWindows.includes(title));
  let dockIndex = $derived(dockState.dockedWindows.indexOf(title));

  // Full-card drag uses a movement threshold so clicks remain usable.

  function updateBounds() {
    if (typeof window === 'undefined') return;
    const minY = getTopBoundary();
    dragBounds = {
      minX: 0,
      maxX: Math.max(0, window.innerWidth - size.width),
      minY,
      maxY: Math.max(minY, window.innerHeight - size.height),
    };
  }

  function handleResizeStart(direction: ResizeDirection, event: PointerEvent) {
    if (event.pointerType === 'gesture' || event.pointerType === 'gesture-grab') return;
    if (event.button !== 0 || isDocked) return;
    event.preventDefault();
    event.stopPropagation();
    bringToFront();
    activeResize = {
      direction,
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: x,
      top: y,
      width: size.width,
      height: size.height,
    };
    isResizing = true;
    _isTransformLockedRef.value = true;
  }

  function handleResizeMove(event: PointerEvent) {
    if (!activeResize || event.pointerId !== activeResize.pointerId) return;
    event.preventDefault();
    const resize = activeResize;
    const dx = event.clientX - resize.pointerX;
    const dy = event.clientY - resize.pointerY;
    const minY = getTopBoundary();
    let left = resize.left;
    let top = resize.top;
    let width = resize.width;
    let height = resize.height;

    if (resize.direction.includes('e')) {
      width = Math.min(
        Math.max(MIN_WINDOW_WIDTH, resize.width + dx),
        Math.max(MIN_WINDOW_WIDTH, Math.min(MAX_WINDOW_WIDTH, window.innerWidth - resize.left)),
      );
    }
    if (resize.direction.includes('w')) {
      width = Math.min(
        Math.max(MIN_WINDOW_WIDTH, resize.width - dx),
        Math.max(MIN_WINDOW_WIDTH, Math.min(MAX_WINDOW_WIDTH, resize.left + resize.width)),
      );
      left = resize.left + resize.width - width;
    }
    if (resize.direction.includes('s')) {
      height = Math.min(
        Math.max(MIN_WINDOW_HEIGHT, resize.height + dy),
        Math.max(MIN_WINDOW_HEIGHT, Math.min(MAX_WINDOW_HEIGHT, window.innerHeight - resize.top)),
      );
    }
    if (resize.direction.includes('n')) {
      const bottom = resize.top + resize.height;
      height = Math.min(
        Math.max(MIN_WINDOW_HEIGHT, resize.height - dy),
        Math.max(MIN_WINDOW_HEIGHT, Math.min(MAX_WINDOW_HEIGHT, bottom - minY)),
      );
      top = bottom - height;
    }

    x = left;
    y = top;
    size = { width, height };
    if (windowEl) {
      windowEl.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    }
  }

  function handleResizeEnd(event: PointerEvent) {
    if (!activeResize || event.pointerId !== activeResize.pointerId) return;
    activeResize = null;
    isResizing = false;
    _isTransformLockedRef.value = false;
    updateBounds();
  }

  function handleGestureResize(event: Event) {
    const detail = (event as CustomEvent<{ phase: 'start' | 'move' | 'end'; scale?: number }>)
      .detail;
    if (detail.phase === 'start') {
      if (isDocked) return;
      gestureResizeStart = { ...size };
      isResizing = true;
      _isTransformLockedRef.value = true;
      return;
    }

    if (detail.phase === 'end') {
      gestureResizeStart = null;
      isResizing = false;
      _isTransformLockedRef.value = false;
      updateBounds();
      return;
    }

    if (!gestureResizeStart || typeof detail.scale !== 'number' || !Number.isFinite(detail.scale)) {
      return;
    }
    const scale = detail.scale;
    const maxWidth = Math.max(MIN_WINDOW_WIDTH, Math.min(MAX_WINDOW_WIDTH, window.innerWidth - x));
    const maxHeight = Math.max(
      MIN_WINDOW_HEIGHT,
      Math.min(MAX_WINDOW_HEIGHT, window.innerHeight - y),
    );
    size = {
      width: Math.min(maxWidth, Math.max(MIN_WINDOW_WIDTH, gestureResizeStart.width * scale)),
      height: Math.min(maxHeight, Math.max(MIN_WINDOW_HEIGHT, gestureResizeStart.height * scale)),
    };
    updateBounds();
  }

  onMount(() => {
    function handleWindowResize() {
      size = {
        width: Math.min(
          size.width,
          MAX_WINDOW_WIDTH,
          Math.max(MIN_WINDOW_WIDTH, window.innerWidth),
        ),
        height: Math.min(
          size.height,
          MAX_WINDOW_HEIGHT,
          Math.max(MIN_WINDOW_HEIGHT, window.innerHeight),
        ),
      };
      updateBounds();
      x = Math.max(0, Math.min(x, dragBounds.maxX));
      y = Math.max(dragBounds.minY, Math.min(y, dragBounds.maxY));
    }

    handleWindowResize();
    window.addEventListener('resize', handleWindowResize);
    window.addEventListener('pointermove', handleResizeMove);
    window.addEventListener('pointerup', handleResizeEnd);
    window.addEventListener('pointercancel', handleResizeEnd);
    windowEl?.addEventListener('nova-gesture-resize', handleGestureResize);
    return () => {
      window.removeEventListener('resize', handleWindowResize);
      window.removeEventListener('pointermove', handleResizeMove);
      window.removeEventListener('pointerup', handleResizeEnd);
      window.removeEventListener('pointercancel', handleResizeEnd);
      windowEl?.removeEventListener('nova-gesture-resize', handleGestureResize);
    };
  });

  $effect(() => {
    if (!windowEl) return;
    // Set docked position in Svelte state
    if (isDocked) {
      x = 20;
      y = Math.max(getTopBoundary(), 70 + dockIndex * 60);
    }
    // Skip DOM transform writes while dragging or resizing — the pointer handler owns it.
    // _isTransformLockedRef is NOT $state, so reading it here doesn't add it as a reactive dep;
    // the effect will never re-run because of a drag start/end, but always reads the
    // latest value via the plain object reference.
    if (_isTransformLockedRef.value) return;
    const scale = isDocked ? 0.5 : 1;
    windowEl.dataset.scale = scale.toString();
    windowEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  });

  function onDragStart() {
    _isTransformLockedRef.value = true; // non-reactive — effect won't re-run, but reads fresh value
    if (isDocked) {
      dockState.undockWindow(title);
    }
  }

  function onDragEnd(finalX: number, finalY: number, e?: PointerEvent) {
    _isTransformLockedRef.value = false; // Allow $effect to resume managing transform
    x = finalX;
    y = finalY;

    if (e && dockState.isDockFrameVisible) {
      const rect = (window as any).__dockDropzoneRect;
      if (rect) {
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          dockState.dockWindow(title);
        } else {
          dockState.undockWindow(title);
        }
      }
    } else {
      dockState.undockWindow(title);
    }
  }

  function handlePointerDown() {
    bringToFront();
    if (isDocked) {
      dockState.bringToFront(title);
    }
  }
</script>

{#if isVisible}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={windowEl}
    onpointerdown={handlePointerDown}
    class="chat-window-wrapper {isDocked ? 'docked' : ''}"
    class:resizing={isResizing}
    data-draggable=""
    style:left="0px"
    style:top="0px"
    style:width="{size.width}px"
    style:height="{size.height}px"
    data-gesture-resizable={!isDocked ? '' : undefined}
    style:z-index={isDocked ? 900 + dockIndex : myZ}
    use:draggable={{
      bounds: dragBounds,
      onStart: onDragStart,
      onEnd: onDragEnd,
    }}
  >
    <div class="chat-window-inner {isDocked ? 'docked' : ''} {isFlipped ? 'flipped' : ''}">
      <div class="front-face">
        <ChatWindowHeader
          {title}
          isMaximized={false}
          isMinimized={false}
          onToggleMinimize={() => {}}
          onToggleMaximize={() => {}}
          onToggleFlip={toggleFlip}
          {onClose}
          mode="default"
        />
        <div class="resize-content" data-no-drag>
          {@render children()}
        </div>
      </div>
      <div class="back-face">
        <ChatWindowHeader onToggleFlip={toggleFlip} mode="back-face" />
        <div class="back-face-content" data-no-drag>
          <!-- Subtle empty state indicator -->
          <svg width="32" height="32" viewBox="0 0 24 24" style="opacity: 0.15;">
            <path
              fill="rgba(0,243,255,1)"
              d="M11 18v-2h2v2zm2-4v-2h2v2zm-2-4V8h2v2zm-2-2V6h2v2zm-2 4H5v2h2zm0 4H5v2h2zm-2-8H5v2h2zm8-4h-2V2h2zm-2 14v-2h2v2zM9 4V2h2v2zm10 10h-2v2h2zm-6 4v-2h2v2zM9 18v-2h2v2zm-4-4h2v2H5zm2-4h2v2H7z"
            />
          </svg>
        </div>
      </div>
    </div>
    {#each RESIZE_HANDLES as handle (handle.direction)}
      <button
        type="button"
        class="resize-handle resize-{handle.direction} gesture-hoverable"
        data-resize-handle={handle.direction}
        aria-label={handle.label}
        tabindex="-1"
        onclick={(event) => event.preventDefault()}
        onpointerdown={(event) => handleResizeStart(handle.direction, event)}
      ></button>
    {/each}
  </div>
{/if}

<style>
  .chat-window-wrapper {
    position: fixed;
    will-change: transform;
    transition:
      width 0.3s ease,
      height 0.3s ease;
    filter: drop-shadow(0 0 12px rgba(0, 243, 255, 0.35));
    transform-origin: top left;
    perspective: 1000px;
  }

  :global(.chat-window-wrapper[data-fist-grabbed='true']) {
    transition: none;
  }

  .chat-window-wrapper.docked {
    transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .chat-window-wrapper.resizing {
    transition: none !important;
  }

  .chat-window-wrapper:global(.dragging) {
    /* Only disable transitions during drag — no z-index or filter change
       (z-index fights with inline myZ; filter change causes stacking context flicker) */
    transition: none !important;
  }

  .chat-window-inner {
    width: 100%;
    height: 100%;
    /* Subtle cyan tint — matches dock bar feel but with a touch of colour */
    background: rgba(0, 243, 255, 0.04);
    border: 1.5px solid rgba(0, 243, 255, 0.55);
    box-shadow:
      inset 0 0 25px rgba(0, 243, 255, 0.07),
      0 0 15px rgba(0, 243, 255, 0.12);
    backdrop-filter: blur(4px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    font-family: 'SF Mono', 'Consolas', 'Courier New', Courier, monospace;
    clip-path: polygon(
      0 0,
      calc(100% - 25px) 0,
      100% 25px,
      100% 100%,
      25px 100%,
      0 calc(100% - 25px)
    );
    position: relative;
    transform-style: preserve-3d;
    transition: transform 0.6s;
  }

  .chat-window-inner.flipped {
    transform: rotateY(180deg);
  }

  .chat-window-inner.docked {
    backdrop-filter: blur(5px);
  }

  .front-face,
  .back-face {
    position: absolute;
    width: 100%;
    height: 100%;
    backface-visibility: hidden;
    display: flex;
    flex-direction: column;
  }

  .back-face {
    transform: rotateY(180deg);
    background: rgba(
      2,
      8,
      14,
      0.95
    ); /* Solid background — prevents front-face from bleeding through */
    border: 1px solid rgba(0, 243, 255, 0.15);
  }

  .back-face-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    width: 100%;
    height: 100%;
    gap: 12px;
    color: rgba(0, 243, 255, 0.25);
    font-size: 0.75rem;
    letter-spacing: 2px;
    text-transform: uppercase;
  }

  .resize-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    width: 100%;
    height: 100%;
  }

  /* Sci-fi corner accents for the cut edges */
  .chat-window-inner::before,
  .chat-window-inner::after {
    content: '';
    position: absolute;
    width: 36px;
    height: 1px;
    background: rgba(0, 243, 255, 0.7);
    pointer-events: none;
    z-index: 10;
    box-shadow: 0 0 6px rgba(0, 243, 255, 0.5);
  }

  .chat-window-inner::before {
    top: 12px;
    right: -6px;
    transform: rotate(45deg);
  }

  .chat-window-inner::after {
    bottom: 12px;
    left: -6px;
    transform: rotate(45deg);
  }

  .resize-handle {
    position: absolute;
    z-index: 20;
    display: block;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    touch-action: none;
  }

  .resize-n,
  .resize-s {
    left: 32px;
    right: 32px;
    height: 10px;
    cursor: ns-resize;
  }

  .resize-n {
    top: 0;
  }

  .resize-s {
    bottom: 0;
  }

  .resize-e,
  .resize-w {
    top: 32px;
    bottom: 32px;
    width: 10px;
    cursor: ew-resize;
  }

  .resize-e {
    right: 0;
  }

  .resize-w {
    left: 0;
  }

  .resize-ne,
  .resize-nw,
  .resize-se,
  .resize-sw {
    width: 40px;
    height: 40px;
  }

  .resize-ne,
  .resize-sw {
    cursor: nesw-resize;
  }

  .resize-nw,
  .resize-se {
    cursor: nwse-resize;
  }

  .resize-ne::after,
  .resize-nw::after,
  .resize-se::after,
  .resize-sw::after {
    content: '';
    position: absolute;
    width: 15px;
    height: 15px;
    opacity: 0.55;
    background: repeating-linear-gradient(
      135deg,
      rgba(0, 243, 255, 0.9) 0 1px,
      transparent 1px 4px
    );
    transition: opacity 0.15s ease;
  }

  .resize-ne:hover::after,
  .resize-nw:hover::after,
  .resize-se:hover::after,
  .resize-sw:hover::after {
    opacity: 1;
  }

  :global(.chat-window-wrapper .resize-ne[data-gesture-hover='true']::after),
  :global(.chat-window-wrapper .resize-nw[data-gesture-hover='true']::after),
  :global(.chat-window-wrapper .resize-se[data-gesture-hover='true']::after),
  :global(.chat-window-wrapper .resize-sw[data-gesture-hover='true']::after) {
    opacity: 1;
  }

  .resize-ne {
    top: 0;
    right: 0;
  }

  .resize-ne::after {
    top: 5px;
    right: 5px;
    transform: rotate(90deg);
  }

  .resize-nw {
    top: 0;
    left: 0;
  }

  .resize-nw::after {
    top: 5px;
    left: 5px;
    transform: rotate(180deg);
  }

  .resize-se {
    right: 0;
    bottom: 0;
  }

  .resize-se::after {
    right: 5px;
    bottom: 5px;
  }

  .resize-sw {
    bottom: 0;
    left: 0;
  }

  .resize-sw::after {
    bottom: 5px;
    left: 5px;
    transform: rotate(270deg);
  }

  .chat-window-wrapper.docked .resize-handle {
    display: none;
  }
</style>
