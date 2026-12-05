<!-- src/lib/components/dock/GhostCanvas.svelte -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  let { children } = $props<{ children?: Snippet }>();
</script>

<main class="ghost-canvas">
  {@render children?.()}
</main>

<style>
  .ghost-canvas {
    width: 100vw;
    height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    background-color: transparent;
    position: relative;
  }
</style>
