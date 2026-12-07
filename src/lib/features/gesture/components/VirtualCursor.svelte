<!-- src/lib/features/gesture/components/VirtualCursor.svelte -->
<!-- Small gesture pointer dot. -->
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
  let cursorX = $derived(gestureStore.lastGesturePos.x);
  let cursorY = $derived(gestureStore.lastGesturePos.y);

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
    <div
      class="cursor-dot"
      class:click={gestureStore.isClicking}
      class:drag={gestureStore.isDragging}
      transition:fade={{ duration: 80 }}
    ></div>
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
    transform: translate3d(var(--x), var(--y), 0);
  }

  .cursor-dot {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #00f3ff;
    border: 1px solid rgba(0, 8, 16, 0.75);
    box-shadow: 0 0 6px rgba(0, 243, 255, 0.9);
    transform: translate(-50%, -50%);
    transition:
      background-color 0.15s ease,
      box-shadow 0.15s ease,
      transform 0.15s ease;
  }

  .virtual-cursor[data-edge-guard-active='true'] .cursor-dot {
    opacity: 0.58;
  }

  .cursor-dot.click {
    background: #ff007f;
    box-shadow: 0 0 8px #ff007f;
    transform: translate(-50%, -50%) scale(1.35);
  }

  .cursor-dot.drag {
    background: #39ff14;
    box-shadow: 0 0 8px #39ff14;
    transform: translate(-50%, -50%) scale(1.4);
  }
</style>
