<!-- src/lib/components/chat/ChatWindowHeader.svelte -->
<script lang="ts">
  let {
    title = 'NOVA',
    onToggleFlip,
    mode = 'default', // New prop
  } = $props<{
    title?: string;
    isMaximized?: boolean;
    isMinimized?: boolean;
    onToggleMinimize?: () => void;
    onToggleMaximize?: () => void;
    onClose?: () => void;
    onToggleFlip?: () => void;
    mode?: 'default' | 'back-face'; // New prop type
  }>();
</script>

<div class="window-header">
  <div class="title-container">
    {#if mode === 'default'}
      <div class="window-title">{title}</div>
    {/if}
    <button class="flip-toggle gesture-hoverable" onclick={onToggleFlip} aria-label="Toggle view">
      <svg width="14" height="14" viewBox="0 0 24 24">
        <path
          fill="currentColor"
          d="M11 18v-2h2v2zm2-4v-2h2v2zm-2-4V8h2v2zm-2-2V6h2v2zm-2 4H5v2h2zm0 4H5v2h2zm-2-8H5v2h2zm8-4h-2V2h2zm-2 14v-2h2v2zM9 4V2h2v2zm10 10h-2v2h2zm-6 4v-2h2v2zM9 18v-2h2v2zm-4-4h2v2H5zm2-4h2v2H7z"
        ></path>
      </svg>
    </button>
  </div>
  {#if mode === 'default'}
    <!-- Add any other default header controls here if they exist, e.g. close button etc. -->
  {/if}
</div>

<style>
  .window-header {
    height: 30px;
    background: transparent;
    border-bottom: none;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    padding: 10px 15px 0 15px;
    user-select: none;
    cursor: grab;
    /* tell the browser this element initiates drag, not scroll */
    touch-action: none;
  }
  .window-header:active {
    cursor: grabbing;
  }

  .title-container {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .window-title {
    color: rgba(0, 243, 255, 0.7);
    font-size: 0.9rem;
    font-weight: bold;
    letter-spacing: 4px;
    text-transform: uppercase;
    text-shadow: 0 0 10px rgba(0, 243, 255, 0.4);
    display: flex;
    align-items: center;
  }

  .flip-toggle {
    background: rgba(0, 243, 255, 0.1);
    border: 1.5px solid rgba(0, 243, 255, 0.3);
    color: rgba(0, 243, 255, 0.7);
    cursor: pointer;
    padding: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
    transition: all 0.2s ease;
  }

  :global(html:not([data-pointer-source='gesture'])) .flip-toggle:hover,
  .flip-toggle:global([data-gesture-hover]) {
    background: rgba(0, 243, 255, 0.2);
    border-color: rgba(0, 243, 255, 0.4);
  }
</style>
