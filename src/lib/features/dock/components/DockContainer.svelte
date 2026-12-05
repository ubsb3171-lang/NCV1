<!-- src/lib/components/dock/DockContainer.svelte -->
<script lang="ts">
  import { uiState } from '$lib/stores/uiStore.svelte';
  import type { Snippet } from 'svelte';

  let { children, el = $bindable<HTMLElement | null>(null) } = $props<{
    children: Snippet;
    el?: HTMLElement | null;
  }>();
</script>

<div
  bind:this={el}
  class="dock-container"
  style="transform: translate({uiState.dockPosition.x}px, {uiState.dockPosition
    .y}px); transition: transform 0.6s cubic-bezier(0.16, 1, 0.3, 1);"
>
  {@render children()}
</div>

<style>
  .dock-container {
    position: absolute;
    bottom: 60px;
    width: min(90vw, 700px);
    max-width: 700px;
    z-index: 1100;
    pointer-events: none;
    left: 50%;
    translate: -50% 0;
  }
</style>
