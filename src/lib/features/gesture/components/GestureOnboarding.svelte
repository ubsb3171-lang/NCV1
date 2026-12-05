<!-- src/lib/features/gesture/components/GestureOnboarding.svelte -->
<script lang="ts">
  import { gestureStore } from '../stores/gestureStore.svelte';
  import { fade, scale } from 'svelte/transition';
  import { onMount } from 'svelte';

  let showOnboarding = $state(false); // hidden until localStorage is checked

  onMount(() => {
    const dismissed = localStorage.getItem('nova-gesture-onboarding-dismissed');
    if (!dismissed) showOnboarding = true;
  });

  function closeOnboarding() {
    showOnboarding = false;
  }
  function dismissPermanently() {
    localStorage.setItem('nova-gesture-onboarding-dismissed', 'true');
    closeOnboarding();
  }
</script>

{#if showOnboarding}
  <div class="onboarding-overlay" transition:fade={{ duration: 300 }}>
    <div class="onboarding-card" transition:scale={{ duration: 350, start: 0.95 }}>
      <div class="card-header">
        <div class="logo-area">
          <svg viewBox="0 0 24 24" class="nova-icon"
            ><path
              d="M12 2L2 12h3v8h14v-8h3L12 2zm0 13c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"
              fill="currentColor"
            /></svg
          >
          <span class="logo-title">NOVA SPATIAL INTERACTION</span>
        </div>
        <button
          class="close-btn gesture-hoverable"
          onclick={closeOnboarding}
          aria-label="Close Onboarding"
        >
          <svg viewBox="0 0 24 24" width="18" height="18"
            ><path
              d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"
              fill="currentColor"
            /></svg
          >
        </button>
      </div>
      <div class="card-content">
        <h2 class="title">Hand-Gesture Navigation Guide</h2>
        <p class="subtitle">Experience frictionless AI computer vision control.</p>
        <div class="gesture-grid">
          <div class="gesture-item hover-state gesture-hoverable">
            <div class="gesture-visual-container">
              <div class="wave-hand-animation">
                <svg viewBox="0 0 24 24" class="gesture-icon"
                  ><path
                    d="M12 2a1 1 0 0 1 1 1v6.5a.5.5 0 0 0 1 0V4a1 1 0 0 1 2 0v5.5a.5.5 0 0 0 1 0V6a1 1 0 0 1 2 0v5a7 7 0 1 1-14 0V8a1 1 0 0 1 2 0v1.5a.5.5 0 0 0 1 0V3a1 1 0 0 1 1-1z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  /></svg
                >
                <div class="glow-ring"></div>
              </div>
            </div>
            <div class="gesture-info">
              <div class="gesture-name">Open Palm (Move)</div>
              <div class="gesture-desc">Show your full open hand to move the cursor.</div>
            </div>
          </div>
          <div class="gesture-item click-state gesture-hoverable">
            <div class="gesture-visual-container">
              <div class="click-hand-animation">
                <svg viewBox="0 0 24 24" class="gesture-icon"
                  ><path
                    d="M12 23a7 7 0 0 1-7-7v-3.5a1 1 0 0 1 2 0V15a.5.5 0 0 0 1 0v-6.5a1 1 0 0 1 2 0V11a.5.5 0 0 0 1 0V5.5a1 1 0 0 1 2 0V11a.5.5 0 0 0 1 0v-.5a1 1 0 0 1 2 0v5.5a7 7 0 0 1-4 7z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  /></svg
                >
                <div class="pulse-ring"></div>
              </div>
            </div>
            <div class="gesture-info">
              <div class="gesture-name">Pinch (Click)</div>
              <div class="gesture-desc">Pinch thumb-middle to click.</div>
            </div>
          </div>
          <div class="gesture-item drag-state gesture-hoverable">
            <div class="gesture-visual-container">
              <div class="drag-hand-animation">
                <svg viewBox="0 0 24 24" class="gesture-icon"
                  ><path
                    d="M12 2a1.5 1.5 0 0 1 1.5 1.5v3.25h1.25a1.5 1.5 0 0 1 0 3h-1.25v2c0 2-1 3.5-3 3.5s-3-1.5-3-3.5v-2H6.25a1.5 1.5 0 0 1 0-3h1.25V3.5A1.5 1.5 0 0 1 9 2h3z"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                  /></svg
                >
              </div>
            </div>
            <div class="gesture-info">
              <div class="gesture-name">Pinch Hold (Drag)</div>
              <div class="gesture-desc">Pinch thumb-index and hold to drag.</div>
            </div>
          </div>
        </div>
      </div>
      <div class="card-footer">
        <button class="secondary-action-btn gesture-hoverable" onclick={dismissPermanently}
          >Don't show again</button
        >
        <button class="primary-action-btn gesture-hoverable" onclick={closeOnboarding}>Start</button
        >
      </div>
    </div>
  </div>
{/if}

<style>
  .onboarding-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    background: rgba(1, 4, 8, 0.7);
    backdrop-filter: blur(8px);
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .onboarding-card {
    background: rgba(1, 4, 8, 0.9);
    border: 1.5px solid rgba(0, 243, 255, 0.3);
    border-radius: 16px;
    width: 100%;
    max-width: 600px;
    box-shadow:
      0 0 40px rgba(0, 243, 255, 0.15),
      inset 0 0 20px rgba(0, 243, 255, 0.05);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 16px 20px;
    background: rgba(0, 243, 255, 0.08);
    border-bottom: 1px solid rgba(0, 243, 255, 0.2);
  }
  .logo-area {
    display: flex;
    align-items: center;
    gap: 8px;
    color: #00f3ff;
  }
  .nova-icon {
    width: 20px;
    height: 20px;
    filter: drop-shadow(0 0 4px #00f3ff);
  }
  .logo-title {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 2px;
    text-shadow: 0 0 5px rgba(0, 243, 255, 0.5);
  }
  .close-btn {
    background: none;
    border: none;
    color: rgba(255, 255, 255, 0.5);
    cursor: pointer;
    transition:
      color 0.2s,
      transform 0.15s;
    padding: 4px;
    border-radius: 50%;
  }
  :global(html:not([data-pointer-source='gesture'])) .close-btn:hover,
  .close-btn:global([data-gesture-hover]) {
    color: #ff007f;
    transform: scale(1.1);
    background: rgba(255, 0, 127, 0.1);
  }
  .card-content {
    padding: 24px 24px 16px;
  }
  .title {
    font-size: 22px;
    font-weight: 800;
    color: #ffffff;
    letter-spacing: -0.5px;
    margin-bottom: 6px;
  }
  .subtitle {
    font-size: 13px;
    color: rgba(255, 255, 255, 0.6);
    margin-bottom: 24px;
    line-height: 1.5;
  }
  .gesture-grid {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .gesture-item {
    display: flex;
    gap: 16px;
    align-items: center;
    padding: 12px 16px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.02);
    border: 1px solid rgba(255, 255, 255, 0.05);
    transition:
      border-color 0.25s ease,
      background 0.25s ease;
  }
  :global(html:not([data-pointer-source='gesture'])) .gesture-item.hover-state:hover,
  .gesture-item.hover-state:global([data-gesture-hover]) {
    border-color: rgba(0, 243, 255, 0.3);
    background: rgba(0, 243, 255, 0.03);
  }
  :global(html:not([data-pointer-source='gesture'])) .gesture-item.click-state:hover,
  .gesture-item.click-state:global([data-gesture-hover]) {
    border-color: rgba(255, 0, 127, 0.3);
    background: rgba(255, 0, 127, 0.03);
  }
  :global(html:not([data-pointer-source='gesture'])) .gesture-item.drag-state:hover,
  .gesture-item.drag-state:global([data-gesture-hover]) {
    border-color: rgba(57, 255, 20, 0.3);
    background: rgba(57, 255, 20, 0.03);
  }
  .gesture-visual-container {
    position: relative;
    width: 48px;
    height: 48px;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 243, 255, 0.05);
    color: #00f3ff;
    flex-shrink: 0;
  }
  .click-state .gesture-visual-container {
    background: rgba(255, 0, 127, 0.05);
    color: #ff007f;
  }
  .drag-state .gesture-visual-container {
    background: rgba(57, 255, 20, 0.05);
    color: #39ff14;
  }
  .gesture-icon {
    width: 28px;
    height: 28px;
  }
  .gesture-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .gesture-name {
    font-size: 14px;
    font-weight: 700;
    color: #ffffff;
  }
  .gesture-desc {
    font-size: 12px;
    color: rgba(255, 255, 255, 0.5);
    line-height: 1.4;
  }
  .glow-ring {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 32px;
    height: 32px;
    border: 1px solid #00f3ff;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    animation: waveGlow 2s infinite ease-out;
  }
  @keyframes waveGlow {
    0% {
      width: 24px;
      height: 24px;
      opacity: 1;
    }
    100% {
      width: 44px;
      height: 44px;
      opacity: 0;
    }
  }
  .pulse-ring {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 20px;
    height: 20px;
    background: rgba(255, 0, 127, 0.2);
    border-radius: 50%;
    transform: translate(-50%, -50%);
    animation: clickPulse 1.5s infinite ease-in-out;
  }
  @keyframes clickPulse {
    0% {
      transform: translate(-50%, -50%) scale(0.6);
      opacity: 0.8;
    }
    50% {
      transform: translate(-50%, -50%) scale(1.2);
      opacity: 0;
    }
    100% {
      transform: translate(-50%, -50%) scale(0.6);
      opacity: 0;
    }
  }
  .drag-hand-animation {
    animation: dragBob 1.8s infinite ease-in-out;
  }
  @keyframes dragBob {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-4px);
    }
  }
  .card-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 16px 20px;
    background: rgba(255, 255, 255, 0.01);
    border-top: 1px solid rgba(255, 255, 255, 0.05);
  }
  .secondary-action-btn {
    background: none;
    border: none;
    color: rgba(255, 255, 255, 0.4);
    font-size: 12.5px;
    cursor: pointer;
    transition: color 0.2s;
    padding: 8px 12px;
  }
  :global(html:not([data-pointer-source='gesture'])) .secondary-action-btn:hover,
  .secondary-action-btn:global([data-gesture-hover]) {
    color: #ffffff;
  }
  .primary-action-btn {
    background: #00f3ff;
    color: #010408;
    border: none;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 700;
    padding: 8px 16px;
    cursor: pointer;
    box-shadow: 0 0 15px rgba(0, 243, 255, 0.4);
    transition:
      background 0.2s,
      box-shadow 0.2s,
      transform 0.15s;
  }
  :global(html:not([data-pointer-source='gesture'])) .primary-action-btn:hover,
  .primary-action-btn:global([data-gesture-hover]) {
    background: #00d2dd;
    box-shadow: 0 0 20px rgba(0, 243, 255, 0.6);
    transform: translateY(-1px);
  }
  .primary-action-btn:active {
    transform: translateY(0);
  }
</style>
