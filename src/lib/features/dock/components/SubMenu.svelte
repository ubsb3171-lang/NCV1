<!-- src/lib/components/dock/SubMenu.svelte -->
<script lang="ts">
  import type { MenuItem } from '$lib/types';
  import { getRadialTransforms, type RadialMenuPlacement } from '$lib/utils/radialMenu';
  import { SUBMENU_DEFAULT_RADIUS } from '$lib/config/constants';

  let { menuItems, isVisible, placement, onItemActivate } = $props<{
    menuItems: MenuItem[];
    isVisible: boolean;
    placement: RadialMenuPlacement;
    onItemActivate: (item: MenuItem) => void;
  }>();

  let radius = $state(SUBMENU_DEFAULT_RADIUS);
  let rafId: number | null = null;

  function updateRadius() {
    if (typeof window === 'undefined') return;
    radius = Math.min(70, window.innerWidth / 10);
  }

  const throttledResizeHandler = () => {
    if (rafId === null) {
      rafId = requestAnimationFrame(() => {
        updateRadius();
        rafId = null;
      });
    }
  };

  $effect(() => {
    if (typeof window === 'undefined') return;
    updateRadius();
    window.addEventListener('resize', throttledResizeHandler);
    return () => {
      window.removeEventListener('resize', throttledResizeHandler);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  });

  let transforms: string[] = $state([]);
  $effect(() => {
    transforms = getRadialTransforms(menuItems, radius, -120, 120, placement);
  });

  function onCircleKeydown(e: KeyboardEvent, item: MenuItem) {
    if (e.key === 'Enter' || e.key === 'Space') {
      e.preventDefault();
      onItemActivate(item);
    }
  }
</script>

<div
  class="sub-menu {isVisible ? 'visible' : ''}"
  data-opens-below={['down', 'top', 'top-left', 'top-right'].includes(placement) ? 'true' : 'false'}
  data-placement={placement}
  role="menu"
  tabindex="-1"
  aria-label="Sub Menu"
>
  {#each menuItems as item, i (item.id)}
    <button
      type="button"
      class="circle-btn gesture-hoverable"
      tabindex="0"
      aria-label={`Action ${item.label}`}
      style={isVisible
        ? `transform: ${transforms[i]}; opacity: 1;`
        : 'transform: none; opacity: 0;'}
      onkeydown={(e) => onCircleKeydown(e, item)}
      onclick={() => onItemActivate(item)}
    >
      {item.label}
    </button>
  {/each}
</div>

<style>
  .sub-menu {
    position: absolute;
    bottom: 5px;
    z-index: 100;
    left: 50%;
    transform: translateX(-50%);
    height: 0px;
    display: flex;
    justify-content: center;
    align-items: center;
    pointer-events: none;
    transition: all 0.4s cubic-bezier(0.16, 1, 0.3, 1);
    width: 100%;
  }
  .sub-menu.visible {
    pointer-events: auto;
  }
  .circle-btn {
    position: absolute;
    width: 45px;
    height: 45px;
    border-radius: 50%;
    background: rgba(0, 243, 255, 0.04);
    border: 1.5px solid rgba(0, 243, 255, 0.5);
    box-shadow: inset 0 0 10px rgba(0, 243, 255, 0.1);
    transition: all 0.5s cubic-bezier(0.16, 1, 0.3, 1);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #00f3ff;
    cursor: pointer;
    transform-origin: bottom center;
    bottom: 20px;
    opacity: 0;
    font-size: 1rem;
    font-weight: bold;
    font-family: 'SF Mono', 'Consolas', 'Courier New', Courier, monospace;
    backdrop-filter: blur(5px);
    user-select: none;
    -webkit-user-select: none;
  }
  :global(html:not([data-pointer-source='gesture'])) .circle-btn:hover,
  .circle-btn:global([data-gesture-hover]) {
    border-color: #ffffff;
    color: #ffffff;
    background: rgba(0, 243, 255, 0.2);
    box-shadow:
      0 0 20px rgba(0, 243, 255, 0.6),
      inset 0 0 15px rgba(0, 243, 255, 0.4);
    filter: brightness(1.2);
  }
  @media (max-width: 500px) {
    .circle-btn {
      width: 35px;
      height: 35px;
      bottom: 20px;
      font-size: 0.8rem;
    }
  }
</style>
