<!-- src/lib/features/gesture/components/VirtualCursor.svelte -->
<!-- Gesture dot matches the custom mouse pointer. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { gestureStore } from '../stores/gestureStore.svelte';
  import {
    isCursorWithinViewport,
    setPointerSource,
    shouldRenderGestureCursor,
  } from '../shouldRenderGestureCursor';

  let isWindowFocused = $state(true);
  let isDocumentVisible = $state(true);
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);
  let useGesture = $derived(
    shouldRenderGestureCursor({
      isWindowFocused,
      isDocumentVisible,
      isCameraActive: gestureStore.isCameraActive,
      cursorSource: gestureStore.cursorSource,
      isCursorWithinViewport: isCursorWithinViewport(
        gestureStore.lastGesturePos.x,
        gestureStore.lastGesturePos.y,
        viewportWidth,
        viewportHeight,
      ),
    }),
  );
  let cursorX = $derived(gestureStore.cursorX);
  let cursorY = $derived(gestureStore.cursorY);

  function handleWindowBlur() {
    isWindowFocused = false;
  }

  function handleWindowFocus() {
    isWindowFocused = true;
  }

  function handleVisibilityChange() {
    isDocumentVisible = document.visibilityState !== 'hidden';
  }

  function handleResize() {
    viewportWidth = window.innerWidth;
    viewportHeight = window.innerHeight;
  }

  onMount(() => {
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('resize', handleResize);
    handleResize();
    handleVisibilityChange();

    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('resize', handleResize);
    };
  });

  $effect(() => {
    if (!useGesture) gestureStore.clearGestureHover();
    return setPointerSource(useGesture ? 'gesture' : 'mouse');
  });
</script>

{#if useGesture}
  <div
    class="virtual-cursor"
    data-edge-guard-active={gestureStore.edgeGuardActive}
    style="--x: {cursorX}px; --y: {cursorY}px;"
  >
    <svg
      class="cursor-dot"
      class:click={gestureStore.isClicking}
      class:drag={gestureStore.isDragging}
      class:magnet={gestureStore.isMagnetLocked}
      transition:fade={{ duration: 80 }}
      viewBox="0 0 10 10"
      aria-hidden="true"
    >
      <circle cx="5" cy="5" r="4" />
    </svg>
  </div>
{/if}

<style>
  .virtual-cursor {
    position: fixed;
    top: 0;
    left: 0;
    pointer-events: none;
    z-index: 99999;
    will-change: transform;
    transform: translate3d(calc(var(--x) - 5px), calc(var(--y) - 5px), 0);
  }

  .cursor-dot {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    width: 10px;
    height: 10px;
    overflow: visible;
    filter: drop-shadow(0 0 3px rgba(0, 243, 255, 0.8));
    transition:
      fill 0.15s ease,
      transform 0.12s ease;
    transform-origin: center;
  }

  .cursor-dot.magnet {
    transform: scale(1.35);
  }

  .cursor-dot circle {
    fill: #00f3ff;
    stroke: #000810;
    stroke-width: 1;
  }

  .virtual-cursor[data-edge-guard-active='true'] .cursor-dot {
    opacity: 0.58;
  }

  .cursor-dot.click circle {
    fill: #ff007f;
  }

  .cursor-dot.drag circle {
    fill: #39ff14;
  }
</style>
