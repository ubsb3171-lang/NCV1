<script lang="ts">
  export type SettingsMenuItem = { id: string; label: string; hint?: string };

  let { items, onSelect } = $props<{
    items: SettingsMenuItem[];
    onSelect: (id: string) => void;
  }>();
</script>

<ul class="menu">
  {#each items as item (item.id)}
    <li>
      <button class="menu-item gesture-hoverable" type="button" onclick={() => onSelect(item.id)}>
        <span class="menu-text">
          <span class="menu-label">{item.label}</span>
          {#if item.hint}<span class="menu-hint">{item.hint}</span>{/if}
        </span>
        <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 5l7 7-7 7" />
        </svg>
      </button>
    </li>
  {/each}
</ul>

<style>
  .menu {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .menu-item {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    background: rgba(0, 0, 0, 0.35);
    border: 1px solid rgba(0, 243, 255, 0.3);
    border-radius: 4px;
    color: #e0e0e0;
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    transition: all 0.2s;
  }

  :global(html:not([data-pointer-source='gesture'])) .menu-item:hover,
  .menu-item:global([data-gesture-hover]) {
    background: rgba(0, 243, 255, 0.1);
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.25);
  }

  .menu-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .menu-label {
    color: #00f3ff;
    font-size: 0.9rem;
    font-weight: bold;
    letter-spacing: 1px;
  }

  .menu-hint {
    color: rgba(0, 243, 255, 0.5);
    font-size: 0.72rem;
    line-height: 1.4;
  }

  .chevron {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: #00f3ff;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
