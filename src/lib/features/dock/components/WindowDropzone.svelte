<script lang="ts">
  import { dockState } from '$lib/features/dock/stores/dockStore.svelte';

  $effect(() => {
    if (typeof window !== 'undefined') {
      if (dockState.isDockFrameVisible) {
        (window as any).__dockDropzoneRect = {
          left: 0,
          right: 300,
          top: 0,
          bottom: window.innerHeight,
        };
      } else {
        (window as any).__dockDropzoneRect = null;
      }
    }
  });

  $effect(() => {
    function handleResize() {
      if (dockState.isDockFrameVisible) {
        (window as any).__dockDropzoneRect = {
          left: 0,
          right: 300,
          top: 0,
          bottom: window.innerHeight,
        };
      }
    }
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  });
</script>

<div class="dropzone-container">
  <button
    class="toggle-btn gesture-hoverable {dockState.isDockFrameVisible ? 'active' : ''}"
    onclick={() => dockState.toggleDockFrame()}
    aria-label="Toggle Dock"
  >
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18" />
    </svg>
  </button>
</div>

<style>
  .dropzone-container {
    position: fixed;
    top: 20px;
    left: 20px;
    z-index: 999;
  }

  .toggle-btn {
    width: 40px;
    height: 40px;
    background: rgba(0, 243, 255, 0.05);
    border: 1px solid rgba(0, 243, 255, 0.3);
    color: rgba(0, 243, 255, 0.7);
    border-radius: 4px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.3s ease;
  }
  :global(html:not([data-pointer-source='gesture'])) .toggle-btn:hover,
  .toggle-btn:global([data-gesture-hover]),
  .toggle-btn.active {
    background: rgba(0, 243, 255, 0.15);
    border-color: #00f3ff;
    color: #fff;
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.2);
  }
  .toggle-btn svg {
    width: 20px;
    height: 20px;
  }
</style>
