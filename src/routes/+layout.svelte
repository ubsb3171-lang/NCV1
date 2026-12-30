<script lang="ts">
  import '../app.css';
  import GesturePreview from '$lib/features/gesture/components/GesturePreview.svelte';
  import VirtualCursor from '$lib/features/gesture/components/VirtualCursor.svelte';
  import GlobalErrorNotice from '$lib/components/GlobalErrorNotice.svelte';

  let { children } = $props();
</script>

<main>
  {@render children()}
</main>

<GesturePreview />
<VirtualCursor />
<GlobalErrorNotice />
