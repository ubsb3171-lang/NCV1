<script lang="ts">
  import { voiceSettings, type SttMode } from '../stores/voiceSettingsStore.svelte';

  const OPTIONS: { mode: SttMode; label: string }[] = [
    { mode: 'cloud', label: 'Cloud' },
    { mode: 'local', label: 'Local' },
  ];
</script>

<div class="setting-section">
  <div class="section-header">
    <span class="section-title">Speech-to-text</span>
    <p class="section-hint">Choose where your voice is turned into text during a phone call.</p>
  </div>

  <div class="toggle-group" role="group" aria-label="Speech-to-text source">
    {#each OPTIONS as option (option.mode)}
      <button
        class="toggle-btn gesture-hoverable"
        class:active={voiceSettings.sttMode === option.mode}
        type="button"
        aria-pressed={voiceSettings.sttMode === option.mode}
        onclick={() => voiceSettings.setSttMode(option.mode)}
      >
        {option.label}
      </button>
    {/each}
  </div>

  {#if voiceSettings.sttMode === 'local'}
    <p class="mode-note">
      Moe STT runs on this computer. Only the text of what you said is sent to Gemini for the reply.
    </p>
  {:else}
    <p class="mode-note">
      Audio and conversation history are sent to Gemini once for transcription and a reply. If Cloud
      models are unavailable or limited, supported models are tried automatically. If Cloud still
      fails, the call falls back to Local STT without changing this preference.
    </p>
  {/if}
</div>

<style>
  .setting-section {
    display: flex;
    flex-direction: column;
    gap: 15px;
  }

  .section-header {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .section-title {
    font-size: 0.9rem;
  }

  .section-hint {
    margin: 0;
    color: rgba(0, 243, 255, 0.5);
    font-size: 0.72rem;
    line-height: 1.4;
  }

  .toggle-group {
    display: flex;
    gap: 10px;
  }

  .toggle-btn {
    flex: 1;
    padding: 10px 16px;
    background: transparent;
    border: 1px solid rgba(0, 243, 255, 0.4);
    border-radius: 4px;
    color: #00f3ff;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.8rem;
    font-weight: bold;
    letter-spacing: 1px;
    transition: all 0.2s;
  }

  :global(html:not([data-pointer-source='gesture'])) .toggle-btn:hover:not(.active),
  .toggle-btn:global([data-gesture-hover]):not(.active) {
    background: rgba(0, 243, 255, 0.1);
  }

  .toggle-btn.active {
    background: rgba(0, 243, 255, 0.2);
    border-color: #00f3ff;
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.3);
  }

  .mode-note {
    margin: 0;
    padding: 6px 10px;
    border-left: 3px solid rgba(0, 243, 255, 0.5);
    border-radius: 4px;
    background: rgba(0, 243, 255, 0.05);
    color: #7df9ff;
    font-size: 0.78rem;
    line-height: 1.5;
  }
</style>
