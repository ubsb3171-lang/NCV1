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
    back,
  } = $props<{
    isVisible: boolean;
    onClose: () => void;
    title?: string;
    children: Snippet;
    back?: Snippet;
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
  let isTransformLocked = $state(false);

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
    isTransformLocked = true;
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
    isTransformLocked = false;
    updateBounds();
  }

  function handleGestureResize(event: Event) {
    const detail = (event as CustomEvent<{ phase: 'start' | 'move' | 'end'; scale?: number }>)
      .detail;
    if (detail.phase === 'start') {
      if (isDocked) return;
      gestureResizeStart = { ...size };
      isResizing = true;
      isTransformLocked = true;
      return;
    }

    if (detail.phase === 'end') {
      gestureResizeStart = null;
      isResizing = false;
      isTransformLocked = false;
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
    if (isTransformLocked) return;
    // Set docked position in Svelte state
    if (isDocked) {
      x = 20;
      y = Math.max(getTopBoundary(), 70 + dockIndex * 60);
    }
    const scale = isDocked ? 0.5 : 1;
    windowEl.dataset.scale = scale.toString();
    windowEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  });

  function onDragStart() {
    isTransformLocked = true;
    if (isDocked) {
      dockState.undockWindow(title);
      if (windowEl) windowEl.dataset.scale = '1';
    }
  }

  function onDragEnd(finalX: number, finalY: number, e?: PointerEvent) {
    x = finalX;
    y = finalY;
    isTransformLocked = false;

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
      onMove: (nextX, nextY) => {
        x = nextX;
        y = nextY;
      },
      onStart: onDragStart,
      onEnd: onDragEnd,
    }}
  >
    <div class="chat-window-inner {isDocked ? 'docked' : ''} {isFlipped ? 'flipped' : ''}">
      <div class="front-face" inert={isFlipped} aria-hidden={isFlipped}>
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
      <div class="back-face" inert={!isFlipped} aria-hidden={!isFlipped}>
        <ChatWindowHeader onToggleFlip={toggleFlip} mode="back-face" />
        <div class="back-face-content" data-no-drag>
          {#if back}
            {@render back()}
          {/if}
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
    font-family: var(--font-ui);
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
    transform: none;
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
  .chat-window-inner.flipped .front-face {
    display: none;
  }

  .back-face {
    z-index: 21;
    display: none;
    transform: none;
    background: rgba(
      2,
      8,
      14,
      0.95
    ); /* Solid background — prevents front-face from bleeding through */
    border: 1px solid rgba(0, 243, 255, 0.15);
  }
  .chat-window-inner.flipped .back-face {
    display: flex;
    transform: none;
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
  :global(.memory-button) {
    min-width: 110px;
    padding: 8px 14px;
    border: 1px solid rgba(0, 243, 255, 0.45);
    border-radius: 6px;
    background: rgba(0, 243, 255, 0.08);
    color: #00f3ff;
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
  }
  :global(.memory-button:hover),
  :global(.memory-button:focus-visible),
  :global(.memory-button[data-gesture-hover]) {
    border-color: #00f3ff;
    background: rgba(0, 243, 255, 0.16);
    box-shadow: 0 0 12px rgba(0, 243, 255, 0.35);
    outline: none;
  }
  :global(.settings-back-placeholder) {
    max-width: 75%;
    margin: 0;
    color: rgba(200, 238, 255, 0.82);
    font-size: 0.82rem;
    line-height: 1.7;
    letter-spacing: 0;
    text-align: center;
    text-transform: none;
    user-select: text;
    -webkit-user-select: text;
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
  .chat-window-inner.flipped ~ .resize-handle {
    pointer-events: none;
  }

  .resize-n,
  .resize-s {
    left: 32px;
    right: 32px;
    height: 10px;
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
    width: 32px;
    height: 32px;
  }

  .resize-ne {
    top: 0;
    right: 0;
  }

  .resize-nw {
    top: 0;
    left: 0;
  }

  .resize-se {
    right: 0;
    bottom: 0;
  }

  .resize-sw {
    bottom: 0;
    left: 0;
  }

  .chat-window-wrapper.docked .resize-handle {
    display: none;
  }
</style>
