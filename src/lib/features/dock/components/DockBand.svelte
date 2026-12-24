<!-- src/lib/features/dock/components/DockBand.svelte -->
<script lang="ts">
  import type { MenuItem } from '$lib/types';
  import DockButton from './DockButton.svelte';

  import SubMenu from './SubMenu.svelte';
  import StarDragHandle from './StarDragHandle.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
  import { gestureStore } from '$lib/features/gesture/stores/gestureStore.svelte';
  import { DOCK_BAND_HEIGHT } from '$lib/config/constants';

  let dockBandEl = $state<HTMLDivElement | null>(null);
  let { menuItems, onSubMenuItemActivate, submenuDelay, dockElement } = $props<{
    menuItems: MenuItem[];
    onSubMenuItemActivate: (item: MenuItem) => void;
    submenuDelay: {
      handleMouseEnter: () => void;
      handleMouseLeave: () => void;
    };
    dockElement: HTMLElement | null;
  }>();

  // Helper to toggle gesture on/off
  function toggleGesture() {
    if (gestureStore.isCameraActive) {
      gestureStore.stopGesture();
    } else {
      gestureStore.startGesture();
    }
  }

  function isSubmenuHoverTarget(target: EventTarget | null): boolean {
    return target instanceof Element && Boolean(target.closest('.inner-star, .circle-btn'));
  }

  function handleSubmenuMouseOver(event: MouseEvent) {
    if (isSubmenuHoverTarget(event.target)) submenuDelay.handleMouseEnter();
  }

  function handleSubmenuMouseOut(event: MouseEvent) {
    if (isSubmenuHoverTarget(event.target) && !isSubmenuHoverTarget(event.relatedTarget)) {
      submenuDelay.handleMouseLeave();
    }
  }

  function handleSubmenuFocusIn(event: FocusEvent) {
    if (isSubmenuHoverTarget(event.target)) submenuDelay.handleMouseEnter();
  }

  function handleSubmenuFocusOut(event: FocusEvent) {
    if (isSubmenuHoverTarget(event.target) && !isSubmenuHoverTarget(event.relatedTarget)) {
      submenuDelay.handleMouseLeave();
    }
  }
</script>

<div
  bind:this={dockBandEl}
  class="dock-band {uiState.isBarHidden ? 'bar-hidden' : ''}"
  data-draggable=""
  data-dock-drag-region=""
  data-no-fist-shrink=""
  style="height: {DOCK_BAND_HEIGHT}px;"
>
  <div class="dock-bg"></div>
  <div class="dock-section left-section">
    <DockButton icon="chat" label="Chat" onClick={() => uiState.toggleChat()} />
    <DockButton
      icon="phone"
      label="Phone"
      isActive={uiState.isVoiceCallOpen}
      onClick={() => uiState.toggleVoiceCall()}
    />
    <DockButton
      icon="hand"
      label="Hand"
      isActive={gestureStore.isCameraActive}
      onClick={toggleGesture}
    />
    <DockButton icon="settings" label="Settings" onClick={() => uiState.toggleSettings()} />
  </div>

  <div
    class="submenu-hover-region"
    class:visible={uiState.isSubMenuVisible}
    role="presentation"
    onmouseover={handleSubmenuMouseOver}
    onmouseout={handleSubmenuMouseOut}
    onfocus={handleSubmenuFocusIn}
    onblur={handleSubmenuFocusOut}
    onfocusin={handleSubmenuFocusIn}
    onfocusout={handleSubmenuFocusOut}
  >
    <SubMenu
      {menuItems}
      isVisible={uiState.isSubMenuVisible}
      onItemActivate={onSubMenuItemActivate}
    />

    <div class="center-protrusion">
      <StarDragHandle
        isBarHidden={uiState.isBarHidden}
        isSubMenuVisible={uiState.isSubMenuVisible}
        onToggleBar={() => uiState.toggleBar()}
        {dockElement}
        dragSurface={dockBandEl}
      />
    </div>
  </div>
</div>

<style>
  .submenu-hover-region {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .dock-band {
    position: relative;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 15px;
    pointer-events: auto;
    touch-action: none;
  }

  .dock-bg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: rgba(0, 243, 255, 0.04);
    border: 1.5px solid rgba(0, 243, 255, 0.55);
    box-shadow:
      inset 0 0 20px rgba(0, 243, 255, 0.07),
      0 0 15px rgba(0, 243, 255, 0.15);
    filter: drop-shadow(0 0 10px rgba(0, 243, 255, 0.2));
    backdrop-filter: blur(3px);
    transition: all 0.5s cubic-bezier(0.16, 1, 0.3, 1);
    z-index: -1;
    clip-path: polygon(
      10px 0,
      100% 0,
      100% calc(100% - 10px),
      calc(100% - 10px) 100%,
      0 100%,
      0 10px
    );
  }

  /* Sci-fi corner accents for the cut edges */
  .dock-bg::before,
  .dock-bg::after {
    content: '';
    position: absolute;
    width: 15px;
    height: 1px;
    background: rgba(0, 243, 255, 0.4);
    pointer-events: none;
    z-index: 10;
    transition: opacity 0.5s;
  }
  .dock-bg::before {
    top: 4px;
    left: -3px;
    transform: rotate(-45deg);
  }
  .dock-bg::after {
    bottom: 4px;
    right: -3px;
    transform: rotate(-45deg);
  }

  .dock-band.bar-hidden .dock-bg {
    opacity: 0;
  }

  .dock-section {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex: 1;
    padding: 0 10px;
    transition:
      opacity 0.4s cubic-bezier(0.16, 1, 0.3, 1),
      transform 0.4s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .dock-band.bar-hidden .dock-section {
    opacity: 0;
    pointer-events: none;
  }
  .dock-band.bar-hidden .left-section {
    transform: translateX(-30px);
  }
  .left-section {
    justify-content: flex-start;
    gap: 40px;
    padding-left: 10px;
  }
  .center-protrusion {
    pointer-events: auto;
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    top: -50px;
    z-index: 10;
  }
  @media (max-width: 500px) {
    .dock-band {
      padding: 0 8px;
    }
  }
</style>
