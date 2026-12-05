<!-- src/lib/features/gesture/components/VirtualCursor.svelte -->
<!-- Single arrow cursor — same design for mouse and gesture. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import { gestureStore } from '../stores/gestureStore.svelte';
  import gestureCursorSvg from '../cursorShape.svg?raw';
  import { getAuthorCursorShapeAtPoint, type GestureCursorShape } from '../cursorAppearance';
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
  let cursorShape: GestureCursorShape = $state('arrow');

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

  $effect(() => {
    if (useGesture) {
      cursorShape = getAuthorCursorShapeAtPoint(cursorX, cursorY);
    }
  });
</script>

{#if useGesture}
  <div
    class="virtual-cursor"
    data-edge-guard-active={gestureStore.edgeGuardActive}
    style="--x: {cursorX}px; --y: {cursorY}px;"
  >
    <div class="cursor-aura" transition:fade={{ duration: 80 }}></div>
    <div
      class="cursor-arrow"
      class:click={gestureStore.isClicking}
      class:drag={gestureStore.isDragging}
      transition:fade={{ duration: 80 }}
    >
      {#if cursorShape === 'arrow'}
        {@html gestureCursorSvg}
      {:else if cursorShape === 'text'}
        <span class="text-cursor"></span>
      {:else if cursorShape === 'not-allowed'}
        <svg class="cursor-shape" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M5.5 5.5l13 13" />
        </svg>
      {:else}
        <svg class="cursor-shape" viewBox="0 0 24 28" aria-hidden="true">
          <path
            d="M7 25V14a1.5 1.5 0 0 1 3 0V8a1.5 1.5 0 0 1 3 0v6-7a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8c0 5-2.5 7-6 7h-2c-2 0-3.5-.5-5-2z"
          />
          {#if cursorShape === 'pointer'}
            <path d="M7 16 4 13a1.5 1.5 0 0 0-2 2l5 6" />
          {/if}
        </svg>
      {/if}
    </div>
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

  .cursor-aura,
  .cursor-arrow {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
  }

  .cursor-aura {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(0, 243, 255, 0.12) 0%, transparent 70%);
    filter: blur(6px);
    transform: translate(-22px, -22px);
  }

  .cursor-arrow {
    filter: drop-shadow(0 0 3px rgba(0, 243, 255, 0.8));
    transition: filter 0.15s ease;
  }

  .virtual-cursor[data-edge-guard-active='true'] .cursor-arrow {
    opacity: 0.58;
  }

  .cursor-arrow :global(path),
  .cursor-shape path,
  .cursor-shape circle {
    fill: rgba(0, 8, 16, 0.55);
    stroke: #00f3ff;
    stroke-width: 1.6;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  .cursor-arrow :global(path) {
    transition: stroke 0.15s ease;
  }

  .cursor-shape {
    width: 22px;
    height: 26px;
    overflow: visible;
  }

  .text-cursor {
    display: block;
    position: relative;
    width: 2px;
    height: 20px;
    margin: 1px 5px;
    background: #00f3ff;
  }

  .text-cursor::before,
  .text-cursor::after {
    content: '';
    position: absolute;
    left: -4px;
    width: 10px;
    height: 2px;
    background: #00f3ff;
  }

  .text-cursor::before {
    top: 0;
  }

  .text-cursor::after {
    bottom: 0;
  }

  .cursor-arrow.click {
    transform: scale(0.78);
    filter: drop-shadow(0 0 7px #ff007f);
  }

  .cursor-arrow.click :global(path) {
    stroke: #ff007f;
  }

  .cursor-arrow.drag {
    transform: scale(1.25);
    filter: drop-shadow(0 0 7px #39ff14);
  }

  .cursor-arrow.drag :global(path) {
    stroke: #39ff14;
  }
</style>
