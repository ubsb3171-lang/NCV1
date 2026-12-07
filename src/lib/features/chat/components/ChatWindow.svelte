<!-- src/lib/components/chat/ChatWindow.svelte -->
<script lang="ts">
  import type { Snippet } from 'svelte';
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

  function getInitialY(): number {
    if (typeof window === 'undefined') return DEFAULT_Y;
    return Math.max(
      getTopBoundary(),
      Math.min(DEFAULT_Y, window.innerHeight - CHAT_WINDOW_SIZE.height - DOCK_TOP_CLEARANCE),
    );
  }

  let x = $state(100);
  let y = $state(getInitialY());
  let windowEl = $state<HTMLDivElement | null>(null);
  let dragBounds = $state({ minX: 0, maxX: 1000, minY: 0, maxY: 1000 });
  let isFlipped = $state(false);
  // Per-window z-index — bumped on every focus so last-touched is always on top
  let myZ = $state(990);
  // Plain (non-reactive) flag so the transform $effect cannot observe it and
  // therefore never re-runs because of a drag start/end change.
  // We write to it synchronously inside event callbacks, then read it in the effect.
  // Because it is NOT $state, Svelte never tracks it → effect won't re-trigger when
  // it changes, but it WILL see the latest value when the effect runs for other reasons.
  let _isDraggingRef = { value: false };

  function bringToFront() {
    myZ = uiState.bumpZ();
  }

  function toggleFlip() {
    isFlipped = !isFlipped;
  }

  let isDocked = $derived(dockState.dockedWindows.includes(title));
  let dockIndex = $derived(dockState.dockedWindows.indexOf(title));

  // Full-card drag: no handle — the entire card is draggable.
  // Interactive zones (chat feed, inputs, buttons) opt out via data-no-drag
  // in the template, and the draggable action uses a movement threshold (5px)
  // so small clicks don't start an accidental drag.

  $effect(() => {
    function updateBounds() {
      if (typeof window !== 'undefined') {
        dragBounds = {
          minX: 0,
          maxX: window.innerWidth - CHAT_WINDOW_SIZE.width,
          minY: getTopBoundary(),
          maxY: window.innerHeight - CHAT_WINDOW_SIZE.height,
        };
      }
    }
    updateBounds();
    function handleResize() {
      updateBounds();
      x = Math.max(0, Math.min(x, dragBounds.maxX));
      y = Math.max(dragBounds.minY, Math.min(y, dragBounds.maxY));
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  });

  $effect(() => {
    if (!windowEl) return;
    // Set docked position in Svelte state
    if (isDocked) {
      x = 20;
      y = Math.max(getTopBoundary(), 70 + dockIndex * 60);
    }
    // Skip DOM transform write while dragging — the draggable action owns the transform.
    // _isDraggingRef is NOT $state, so reading it here doesn't add it as a reactive dep;
    // the effect will never re-run because of a drag start/end, but always reads the
    // latest value via the plain object reference.
    if (_isDraggingRef.value) return;
    const scale = isDocked ? 0.5 : 1;
    windowEl.dataset.scale = scale.toString();
    windowEl.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  });

  function onDragStart() {
    _isDraggingRef.value = true; // non-reactive — effect won't re-run, but reads fresh value
    if (isDocked) {
      dockState.undockWindow(title);
    }
  }

  function onDragEnd(finalX: number, finalY: number, e?: PointerEvent) {
    _isDraggingRef.value = false; // Allow $effect to resume managing transform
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
    data-draggable=""
    style:left="0px"
    style:top="0px"
    style:width="{CHAT_WINDOW_SIZE.width}px"
    style:height="{CHAT_WINDOW_SIZE.height}px"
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

  .chat-window-wrapper.docked {
    transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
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
</style>
