<!-- src/lib/components/dock/DockButton.svelte -->
<script lang="ts">
  import Icon from '$lib/components/Icon.svelte';

  let {
    icon,
    label,
    onClick,
    isActive = false,
  } = $props<{
    icon: 'chat' | 'phone' | 'hand' | 'settings';
    label: string;
    onClick: () => void;
    isActive?: boolean;
  }>();
</script>

<button
  class="node-btn gesture-hoverable {isActive ? 'active' : ''}"
  type="button"
  tabindex="0"
  aria-label={label}
  onclick={onClick}
>
  <Icon name={icon} />
</button>

<style>
  .node-btn {
    --btn-width: 32px;
    --btn-height: 32px;
    --btn-bg: transparent;
    --btn-border-color: rgba(0, 243, 255, 0.2);
    --btn-border-radius: 4px;
    --btn-hover-scale: 1.08;
    --btn-hover-border-color: #00f3ff;
    --btn-hover-shadow: 0 0 10px rgba(0, 243, 255, 0.4), inset 0 0 10px rgba(0, 243, 255, 0.1);
    --btn-svg-width: 16px;
    --btn-svg-height: 16px;
    --btn-svg-color: rgba(0, 243, 255, 0.5);
    --btn-svg-hover-color: #00f3ff;
    --btn-transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .node-btn {
    position: relative;
    z-index: 1;
    width: var(--btn-width);
    height: var(--btn-height);
    border: 1px solid var(--btn-border-color);
    border-radius: var(--btn-border-radius);
    display: flex;
    justify-content: center;
    align-items: center;
    cursor: pointer;
    background-color: var(--btn-bg);
    transition: var(--btn-transition);
    user-select: none;
    -webkit-user-select: none;
  }

  :global(html:not([data-pointer-source='gesture'])) .node-btn:hover,
  .node-btn:global([data-gesture-hover]),
  .node-btn.active {
    border-color: var(--btn-hover-border-color);
    transform: scale(var(--btn-hover-scale));
    box-shadow: var(--btn-hover-shadow);
  }

  .node-btn.active {
    background-color: rgba(0, 243, 255, 0.1);
  }

  .node-btn :global(svg) {
    width: var(--btn-svg-width);
    height: var(--btn-svg-height);
    color: var(--btn-svg-color);
    transition: stroke 0.3s ease;
  }

  .node-btn.active :global(svg),
  .node-btn.active :global(svg *),
  :global(html:not([data-pointer-source='gesture'])) .node-btn:hover :global(svg),
  :global(html:not([data-pointer-source='gesture'])) .node-btn:hover :global(svg *),
  .node-btn:global([data-gesture-hover]) :global(svg),
  .node-btn:global([data-gesture-hover]) :global(svg *) {
    stroke: var(--btn-svg-hover-color);
    color: var(--btn-svg-hover-color);
  }
</style>
