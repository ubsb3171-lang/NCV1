<script lang="ts">
  import type { CallPhase } from '../../services/callFlow';

  let {
    phase,
    muted,
    captionsOn,
    onMute,
    onCaptions,
    onVideo,
    onEnd,
    onRetry,
    onClose,
  }: {
    phase: CallPhase;
    muted: boolean;
    captionsOn: boolean;
    onMute: () => void;
    onCaptions: () => void;
    onVideo: () => void;
    onEnd: () => void;
    onRetry: () => void;
    onClose: () => void;
  } = $props();

  const idle = $derived(phase === 'idle' || phase === 'error');
</script>

{#if idle}
  <div class="idle-actions">
    <button class="retry-button gesture-hoverable" type="button" onclick={onRetry}>
      ပြန်လည်ခေါ်ဆိုမည်
    </button>
    <button class="close-button gesture-hoverable" type="button" onclick={onClose}>
      ပိတ်မည်
    </button>
  </div>
{:else}
  <div class="call-controls">
    <button
      class="round-button mute-button gesture-hoverable"
      class:active={muted}
      type="button"
      aria-label={muted ? 'အသံပြန်ဖွင့်' : 'အသံပိတ်'}
      title={muted ? 'အသံပြန်ဖွင့်' : 'အသံပိတ်'}
      aria-pressed={muted}
      onclick={onMute}
    >
      {#if muted}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
          ><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="m19 9-6 6m0-6 6 6" /></svg
        >
      {:else}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
          ><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path
            d="M15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"
          /></svg
        >
      {/if}
    </button>
    <button
      class="round-button cc-button gesture-hoverable"
      class:active={captionsOn}
      type="button"
      aria-label="စာတန်း"
      title="စာတန်း"
      aria-pressed={captionsOn}
      onclick={onCaptions}>CC</button
    >
    <button
      class="round-button video-button gesture-hoverable"
      type="button"
      aria-label="Video coming later"
      title="coming later"
      disabled
      onclick={onVideo}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        ><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m16 10 5-3v10l-5-3" /></svg
      >
    </button>
    <button
      class="round-button end-button gesture-hoverable"
      type="button"
      aria-label="ခေါ်ဆိုမှု ရပ်မည်"
      title="ခေါ်ဆိုမှု ရပ်မည်"
      onclick={onEnd}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
        ><path d="M6 15c4-4 8-4 12 0M4 12c5-5 11-5 16 0" /><path d="m7 18 3-3m7 3-3-3" /></svg
      >
    </button>
  </div>
{/if}

<style>
  .call-controls,
  .idle-actions {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 14px;
    width: 100%;
  }
  .idle-actions {
    flex-direction: column;
  }
  .round-button,
  .retry-button,
  .close-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    font: inherit;
    cursor: pointer;
  }
  .round-button {
    width: 48px;
    height: 48px;
    padding: 0;
    border: 1px solid rgba(0, 243, 255, 0.5);
    background: rgba(0, 243, 255, 0.08);
    color: #00f3ff;
  }
  .round-button svg {
    width: 22px;
    height: 22px;
  }
  .round-button.active,
  .cc-button.active {
    background: #00f3ff;
    color: #001018;
  }
  .video-button:disabled {
    opacity: 0.28;
    cursor: default;
  }
  .end-button {
    border-color: rgba(255, 92, 92, 0.85);
    background: #d93c3c;
    color: #fff;
  }
  .retry-button,
  .close-button {
    width: min(100%, 240px);
    min-height: 42px;
    padding: 0 20px;
  }
  .retry-button {
    border: 1px solid rgba(0, 243, 255, 0.5);
    background: rgba(0, 243, 255, 0.08);
    color: #00f3ff;
  }
  .close-button {
    border: 1px solid rgba(215, 251, 255, 0.25);
    background: rgba(215, 251, 255, 0.05);
    color: rgba(215, 251, 255, 0.75);
  }
  :global(html:not([data-pointer-source='gesture'])) .round-button:hover:not(:disabled),
  .round-button:global([data-gesture-hover]):not(:disabled),
  :global(html:not([data-pointer-source='gesture'])) .retry-button:hover,
  .retry-button:global([data-gesture-hover]),
  :global(html:not([data-pointer-source='gesture'])) .close-button:hover,
  .close-button:global([data-gesture-hover]) {
    filter: drop-shadow(0 0 7px rgba(0, 243, 255, 0.55));
  }
  @media (max-width: 430px) {
    .call-controls {
      gap: 8px;
    }
    .round-button {
      width: 44px;
      height: 44px;
    }
  }
</style>
