<!-- src/lib/features/dock/components/DockBand.svelte -->
<script lang="ts">
  import type { MenuItem } from '$lib/types';
  import DockButton from './DockButton.svelte';

  import SubMenu from './SubMenu.svelte';
  import StarDragHandle from './StarDragHandle.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
  import { gestureStore } from '$lib/features/gesture/stores/gestureStore.svelte';
  import {
    DOCK_BAND_HEIGHT,
    STAR_OUTER_RING_SIZE,
    SUBMENU_DEFAULT_RADIUS,
  } from '$lib/config/constants';
  import type { RadialMenuPlacement } from '$lib/utils/radialMenu';
  import { getTopBoundary } from '$lib/utils/clampToWorkArea';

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
  let submenuPlacement = $state<RadialMenuPlacement>('up');
  let placementFrameId: number | null = null;
  let homeArrivalTimer: number | null = null;
  let returningHome = false;

  function updateSubmenuPlacement() {
    if (returningHome) return;
    const band = dockBandEl;
    const hub = band?.querySelector<HTMLElement>('.outer-ring');
    if (!hub) return;
    if (uiState.dockPosition.x === 0 && uiState.dockPosition.y === 0 && uiState.isSubMenuVisible) {
      if (submenuPlacement !== 'bottom') submenuPlacement = 'bottom';
      return;
    }

    const rect = hub.getBoundingClientRect();
    const leftSpace = rect.left;
    const rightSpace = window.innerWidth - rect.right;
    const edgeClearance = SUBMENU_DEFAULT_RADIUS + 22.5;
    const centerY = rect.top + rect.height / 2;
    const topSpace = centerY - getTopBoundary();
    const bottomSpace = window.innerHeight - centerY;
    const nearLeft = leftSpace < edgeClearance;
    const nearRight = rightSpace < edgeClearance;
    const nearTop = topSpace < edgeClearance;
    const nearBottom = bottomSpace < edgeClearance;
    let nextPlacement: RadialMenuPlacement;

    if (nearTop && nearLeft) {
      nextPlacement = 'top-left';
    } else if (nearTop && nearRight) {
      nextPlacement = 'top-right';
    } else if (nearBottom && nearLeft) {
      nextPlacement = 'bottom-left';
    } else if (nearBottom && nearRight) {
      nextPlacement = 'bottom-right';
    } else if (nearLeft) {
      nextPlacement = 'right';
    } else if (nearRight) {
      nextPlacement = 'left';
    } else if (nearTop) {
      nextPlacement = 'top';
    } else if (nearBottom) {
      nextPlacement = 'bottom';
    } else {
      nextPlacement =
        rect.top - getTopBoundary() < SUBMENU_DEFAULT_RADIUS - STAR_OUTER_RING_SIZE / 2
          ? 'down'
          : 'up';
    }

    if (submenuPlacement !== nextPlacement) submenuPlacement = nextPlacement;
  }

  function scheduleSubmenuPlacement() {
    if (returningHome) return;
    if (placementFrameId !== null) return;
    placementFrameId = requestAnimationFrame(() => {
      placementFrameId = null;
      updateSubmenuPlacement();
    });
  }

  function cancelHomeArrival() {
    if (homeArrivalTimer !== null) window.clearTimeout(homeArrivalTimer);
    homeArrivalTimer = null;
    returningHome = false;
  }

  function startHomeArrival() {
    if (homeArrivalTimer !== null) window.clearTimeout(homeArrivalTimer);
    returningHome = true;
    submenuPlacement = 'bottom';
    homeArrivalTimer = window.setTimeout(() => {
      homeArrivalTimer = null;
      returningHome = false;
      updateSubmenuPlacement();
    }, 650);
  }

  $effect(() => {
    const dockPosition = uiState.dockPosition;
    const isSubMenuVisible = uiState.isSubMenuVisible;
    if (!dockBandEl) return;
    void dockPosition.x;
    void dockPosition.y;
    void isSubMenuVisible;

    const atHome = dockPosition.x === 0 && dockPosition.y === 0;
    if (atHome && isSubMenuVisible) startHomeArrival();
    else if (!atHome) cancelHomeArrival();
    if (!returningHome) updateSubmenuPlacement();
    window.addEventListener('resize', updateSubmenuPlacement);
    return () => window.removeEventListener('resize', updateSubmenuPlacement);
  });

  $effect(() => () => {
    if (placementFrameId !== null) cancelAnimationFrame(placementFrameId);
    if (homeArrivalTimer !== null) window.clearTimeout(homeArrivalTimer);
  });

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

  function handleToggleBar() {
    const wasVisible = uiState.isSubMenuVisible;
    uiState.toggleBar();
    if (wasVisible) uiState.setSubMenuVisible(true);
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
    onpointerdown={cancelHomeArrival}
    onpointermove={scheduleSubmenuPlacement}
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
      placement={submenuPlacement}
      onItemActivate={onSubMenuItemActivate}
    />

    <div class="center-protrusion">
      <StarDragHandle
        isBarHidden={uiState.isBarHidden}
        isSubMenuVisible={uiState.isSubMenuVisible}
        onToggleBar={handleToggleBar}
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
    z-index: 110;
  }
  @media (max-width: 500px) {
    .dock-band {
      padding: 0 8px;
    }
  }
</style>
