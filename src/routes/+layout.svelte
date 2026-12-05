<script lang="ts">
  import '../app.css';
  import { initGlobalErrorHandler } from '$lib/services/errorHandler';
  import { onMount } from 'svelte';
  import GesturePreview from '$lib/features/gesture/components/GesturePreview.svelte';
  import VirtualCursor from '$lib/features/gesture/components/VirtualCursor.svelte';
  import TitleBar from '$lib/components/TitleBar.svelte';

  let { children } = $props();

  onMount(() => {
    initGlobalErrorHandler();
  });
</script>

<TitleBar />

<main>
  {@render children()}
</main>

<GesturePreview />
<VirtualCursor />
