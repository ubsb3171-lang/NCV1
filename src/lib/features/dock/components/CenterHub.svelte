<!-- src/lib/components/dock/CenterHub.svelte -->
<script lang="ts">
  import GhostCanvas from './GhostCanvas.svelte';
  import DockContainer from './DockContainer.svelte';
  import DockBand from './DockBand.svelte';
  import { createSubmenuDelay } from '$lib/utils/submenuDelay';
  import { uiState } from '$lib/stores/uiStore.svelte';
  import type { MenuItem } from '$lib/types';

  let { menuItems, onSubMenuItemActivate } = $props<{
    menuItems: MenuItem[];
    onSubMenuItemActivate: (item: MenuItem) => void;
  }>();

  const submenuDelay = createSubmenuDelay(
    () => uiState.setSubMenuVisible(true),
    () => uiState.setSubMenuVisible(false),
    2000, // 2s grace period — gives gesture users time to move to a button
  );

  $effect(() => () => submenuDelay.cleanup());

  let dockEl = $state<HTMLElement | null>(null);
</script>

<GhostCanvas>
  <DockContainer bind:el={dockEl}>
    <DockBand {menuItems} {onSubMenuItemActivate} {submenuDelay} dockElement={dockEl} />
  </DockContainer>
</GhostCanvas>
