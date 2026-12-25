<!-- src/lib/components/dock/StarDragHandle.svelte -->
<script lang="ts">
  import { useDockDrag } from '$lib/features/dock/hooks/useDockDrag.svelte';
  import { STAR_OUTER_RING_SIZE } from '$lib/config/constants';

  let {
    isBarHidden,
    isSubMenuVisible,
    onToggleBar,
    dockElement,
    dragSurface = null,
  } = $props<{
    isBarHidden: boolean;
    isSubMenuVisible: boolean;
    onToggleBar: () => void;
    dockElement: HTMLElement | null;
    dragSurface?: HTMLElement | null;
  }>();

  let starEl = $state<HTMLDivElement | null>(null);
  const dockBandMargins = () => ({
    top: isBarHidden ? 0 : 30,
    right: 0,
    bottom: 0,
    left: 0,
  });
  const drag = useDockDrag(
    () => starEl,
    () => dockElement,
    {
      dragSurface: () => dragSurface ?? starEl,
      boundsElement: () => {
        if (isBarHidden && starEl) {
          return starEl.querySelector<HTMLElement>('.outer-ring') ?? starEl;
        }
        return dragSurface ?? starEl;
      },
      margins: () => (dragSurface ? dockBandMargins() : undefined),
    },
  );
  const dragSurfaceSize = STAR_OUTER_RING_SIZE + 40;

  function handleHubClick(event: MouseEvent) {
    if (drag.consumeClick()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    onToggleBar();
  }
</script>

<div
  bind:this={starEl}
  class="drag-surface gesture-hoverable {drag.isDragging ? 'dragging' : ''}"
  data-draggable=""
  data-no-fist-shrink=""
  data-magnet-off
  role="presentation"
  style="width: {dragSurfaceSize}px; height: {dragSurfaceSize}px;"
>
  <div
    class="outer-ring gesture-hoverable {isBarHidden ? 'is-hidden-bar' : ''}"
    role="presentation"
    style="width: {STAR_OUTER_RING_SIZE}px; height: {STAR_OUTER_RING_SIZE}px;"
  >
    <button
      class="inner-star"
      tabindex="0"
      aria-label="AETHER Control Hub"
      aria-expanded={isSubMenuVisible}
      onclick={handleHubClick}
      onkeydown={(event) => {
        if (event.key === 'Enter' || event.key === 'Space') {
          event.preventDefault();
          onToggleBar();
        }
      }}
    >
      <svg viewBox="0 0 100 100" class="star-svg arc-svg" fill="none" stroke="currentColor">
        <circle cx="50" cy="50" r="42" stroke-width="2" stroke-dasharray="10 5" opacity="0.8" />
        <circle cx="50" cy="50" r="32" stroke-width="4" opacity="0.4" />
        <polygon points="50,25 72,63 28,63" stroke-width="2" opacity="0.9" />
        <circle cx="50" cy="50" r="12" fill="currentColor" opacity="0.8" />
        <circle cx="50" cy="50" r="48" stroke-width="1" opacity="0.5" />
      </svg>
    </button>
  </div>
</div>

<style>
  .drag-surface {
    position: relative;
    display: flex;
    justify-content: center;
    align-items: center;
    border-radius: 50%;
    pointer-events: auto;
    touch-action: none;
  }
  .outer-ring {
    /* width/height are controlled by inline style */
    background-color: rgba(0, 243, 255, 0.04);
    border: 2px solid rgba(0, 243, 255, 0.75);
    border-radius: 50%;
    display: flex;
    justify-content: center;
    align-items: center;
    box-shadow:
      0 0 20px rgba(0, 243, 255, 0.35),
      inset 0 0 15px rgba(0, 243, 255, 0.08);
    backdrop-filter: blur(3px);
    transition:
      border-color 0.3s ease,
      box-shadow 0.3s ease;
    pointer-events: auto;
  }
  .inner-star {
    width: 44px;
    height: 44px;
    background: radial-gradient(circle, rgba(0, 243, 255, 0.2) 0%, transparent 70%);
    border: 1px solid rgba(0, 243, 255, 0.5);
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    color: #00f3ff;
    transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
    box-shadow: inset 0 0 6px rgba(0, 243, 255, 0.5);
    padding: 0;
  }
  :global(html:not([data-pointer-source='gesture'])) .inner-star:hover,
  .inner-star:focus-visible,
  .inner-star:global([data-gesture-hover]) {
    color: #ffffff;
    border-color: #ffffff;
    outline: none;
    transform: scale(1.05);
    box-shadow:
      0 0 20px rgba(0, 243, 255, 0.6),
      inset 0 0 10px rgba(0, 243, 255, 0.4);
    background: radial-gradient(circle, rgba(0, 243, 255, 0.4) 0%, transparent 70%);
  }
  .star-svg {
    width: 32px;
    height: 32px;
    transition: transform 2s linear;
    pointer-events: none;
  }
  :global(html:not([data-pointer-source='gesture'])) .inner-star:hover .star-svg,
  .inner-star:global([data-gesture-hover]) .star-svg {
    transform: rotate(180deg);
  }
  .arc-svg circle,
  .arc-svg polygon {
    filter: drop-shadow(0 0 2px #00f3ff);
  }
</style>
