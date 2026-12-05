<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen, type UnlistenFn } from '@tauri-apps/api/event';
  import { getCurrentWindow, LogicalSize, LogicalPosition } from '@tauri-apps/api/window';
  import { getCurrentWebview } from '@tauri-apps/api/webview';

  const appWindow = getCurrentWindow();
  const gestureWebTabSpikeEnabled =
    typeof __NOVA_GESTURE_WEB_TAB_SPIKE__ !== 'undefined' && __NOVA_GESTURE_WEB_TAB_SPIKE__;

  let isMaximized = $state(false);
  let isMiniMode = $state(false);
  let webTabOpen = $state(false);
  let webTabReady = $state(false);
  let webTabError = $state('');
  let webTabBusy = $state(false);
  let webTabListenerReady = $state(false);
  let unlistenReady: UnlistenFn | null = null;

  // Store the fullscreen dimensions for calculating 50%
  let fullscreenLogicalWidth = 0;
  let fullscreenLogicalHeight = 0;

  onMount(() => {
    let unlistenFn: (() => void) | null = null;

    // Expose --titlebar-height so other components can clamp against the real bar height
    const titlebarEl = document.getElementById('custom-titlebar');
    if (titlebarEl) {
      // Set once synchronously before the observer fires
      document.documentElement.style.setProperty(
        '--titlebar-height',
        titlebarEl.getBoundingClientRect().height + 'px',
      );
      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const rect = entry.target.getBoundingClientRect();
          document.documentElement.style.setProperty('--titlebar-height', rect.height + 'px');
        }
      });
      resizeObserver.observe(titlebarEl);
      // Store for cleanup
      (window as any).__titlebarResizeObserver = resizeObserver;
    }

    if (gestureWebTabSpikeEnabled) {
      window.addEventListener('nova-gesture-web-tab-input', onGestureWebTabInput);
    }

    (async () => {
      if (gestureWebTabSpikeEnabled) {
        try {
          unlistenReady = await listen('gesture-web-tab-ready', () => {
            webTabReady = true;
          });
          webTabListenerReady = true;
        } catch (error) {
          webTabError = String(error);
          console.error('Failed to subscribe to gesture web tab readiness', error);
        }
      }

      isMaximized = await appWindow.isMaximized();

      // On first launch, maximize the window automatically
      if (!isMaximized) {
        await appWindow.maximize();
        isMaximized = true;
      }

      const unlisten = await appWindow.onResized(async () => {
        if (!isMiniMode) {
          isMaximized = await appWindow.isMaximized();
        }
      });
      unlistenFn = unlisten;
    })();

    return () => {
      unlistenFn?.();
      unlistenReady?.();
      window.removeEventListener('nova-gesture-web-tab-input', onGestureWebTabInput);
      (window as any).__titlebarResizeObserver?.disconnect();
    };
  });

  async function toggleWebTab() {
    if (webTabBusy || !webTabListenerReady) return;
    webTabBusy = true;
    webTabError = '';
    try {
      if (webTabOpen) {
        await invoke('close_gesture_web_tab');
        webTabOpen = false;
        webTabReady = false;
        window.dispatchEvent(
          new CustomEvent('nova-gesture-web-tab-routing', { detail: { active: false } }),
        );
      } else {
        webTabReady = false;
        await invoke('open_gesture_web_tab', { url: 'https://www.youtube.com/' });
        webTabOpen = true;
        window.dispatchEvent(
          new CustomEvent('nova-gesture-web-tab-routing', { detail: { active: true } }),
        );
      }
    } catch (error) {
      webTabError = String(error);
      console.error('Gesture web tab operation failed', error);
    } finally {
      webTabBusy = false;
    }
  }

  async function onGestureWebTabInput(event: Event) {
    if (!webTabOpen) return;
    const inputEvent = event as CustomEvent<{
      x: number;
      y: number;
      action: 'hover' | 'click' | 'scroll-up' | 'scroll-down';
    }>;
    inputEvent.preventDefault();
    if (!webTabReady) return;
    const { x, y, action } = inputEvent.detail;

    try {
      const childHeight = Math.max(1, window.innerHeight - 32);
      await invoke('send_gesture_web_tab_input', {
        input: {
          x: Math.max(0, Math.min(1, x / window.innerWidth)),
          y: Math.max(0, Math.min(1, (y - 32) / childHeight)),
          action,
        },
      });
    } catch (error) {
      webTabError = String(error);
      console.error('Gesture web tab input failed', error);
    }
  }

  async function minimize() {
    await appWindow.minimize();
  }

  async function toggleMaximize() {
    if (isMaximized && !isMiniMode) {
      // Currently fullscreen → Go to Mini Mode (50%)
      // Capture the current maximized window size (physical pixels)
      const size = await appWindow.innerSize();
      const factor = await appWindow.scaleFactor();
      fullscreenLogicalWidth = size.width / factor;
      fullscreenLogicalHeight = size.height / factor;

      const miniWidth = Math.round(fullscreenLogicalWidth / 2);
      const miniHeight = Math.round(fullscreenLogicalHeight / 2);

      // Unmaximize and resize
      await appWindow.unmaximize();
      await appWindow.setSize(new LogicalSize(miniWidth, miniHeight));

      // Center the window on screen
      const centerX = Math.round((fullscreenLogicalWidth - miniWidth) / 2);
      const centerY = Math.round((fullscreenLogicalHeight - miniHeight) / 2);
      await appWindow.setPosition(new LogicalPosition(centerX, centerY));

      // Lock resizing
      await appWindow.setResizable(false);

      // Native WebView zoom → exact 50% miniature (like Ctrl+- in browser)
      await getCurrentWebview().setZoom(0.5);
      isMiniMode = true;
      isMaximized = false;
    } else {
      // Currently mini mode → Go to Fullscreen
      await getCurrentWebview().setZoom(1.0);
      isMiniMode = false;
      await appWindow.setResizable(true);
      await appWindow.maximize();
      isMaximized = true;
    }
  }

  async function close() {
    await appWindow.close();
  }
</script>

<div id="custom-titlebar" data-tauri-drag-region class="titlebar">
  <div class="title">NOVA</div>
  {#if gestureWebTabSpikeEnabled}
    <button
      class="spike-btn gesture-hoverable"
      class:active={webTabOpen}
      onclick={toggleWebTab}
      disabled={!webTabListenerReady || webTabBusy}
      title={webTabError || (webTabReady ? 'Gesture web tab ready' : 'Feature-flagged demo')}
      aria-label={webTabOpen ? 'Close gesture web tab' : 'Open gesture web tab'}
    >
      {webTabOpen ? 'Close web tab' : 'Open web tab'}
    </button>
  {/if}
  <div class="controls">
    <button onclick={minimize} class="control-btn gesture-hoverable" aria-label="Minimize">
      <svg width="12" height="12" viewBox="0 0 12 12"><path d="M0 6 H12" /></svg>
    </button>
    <button
      onclick={toggleMaximize}
      class="control-btn gesture-hoverable"
      aria-label={isMaximized ? 'Restore' : 'Maximize'}
    >
      {#if isMaximized}
        <svg width="12" height="12" viewBox="0 0 12 12">
          <path d="M3 0 H11 V8 H3 Z M0 3 H8 V11 H0 Z" />
        </svg>
      {:else}
        <svg width="12" height="12" viewBox="0 0 12 12"><path d="M0 0 H12 V12 H0 Z" /></svg>
      {/if}
    </button>
    <button onclick={close} class="control-btn close-btn gesture-hoverable" aria-label="Close">
      <svg width="12" height="12" viewBox="0 0 12 12"><path d="M0 0 L12 12 M12 0 L0 12" /></svg>
    </button>
  </div>
</div>

<style>
  .titlebar {
    height: 32px;
    background: rgba(2, 8, 14, 0.95);
    border-bottom: 1px solid rgba(0, 243, 255, 0.15);
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 10px;
    user-select: none;
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    z-index: 10000;
    overflow: hidden;
  }

  .title {
    font-family: 'Segoe UI', sans-serif;
    font-weight: bold;
    color: rgba(0, 243, 255, 0.8);
    padding-left: 8px;
  }

  .spike-btn {
    height: 24px;
    margin-left: auto;
    padding: 0 8px;
    background: transparent;
    border: 1px solid rgba(0, 243, 255, 0.3);
    border-radius: 3px;
    color: #00f3ff;
    font-size: 0.68rem;
  }

  .spike-btn.active {
    border-color: rgba(0, 243, 255, 0.8);
  }

  .controls {
    display: flex;
    gap: 2px;
  }

  .control-btn {
    width: 32px;
    height: 32px;
    background: transparent;
    border: none;
    color: white;
    display: flex;
    justify-content: center;
    align-items: center;
    border-radius: 0; /* Sharp corners */
  }

  .control-btn svg {
    stroke: rgba(0, 243, 255, 0.7);
    stroke-width: 1.5;
    fill: none;
  }

  :global(html:not([data-pointer-source='gesture'])) .control-btn:hover,
  .control-btn:global([data-gesture-hover]) {
    background: rgba(0, 243, 255, 0.1);
  }

  :global(html:not([data-pointer-source='gesture'])) .close-btn:hover,
  .close-btn:global([data-gesture-hover]) {
    background: rgba(255, 0, 0, 0.8);
  }

  :global(html:not([data-pointer-source='gesture'])) .close-btn:hover svg,
  .close-btn:global([data-gesture-hover]) svg {
    stroke: white;
  }
</style>
