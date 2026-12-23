<script lang="ts">
  import { callSettings, type VadMode } from '../stores/callSettingsStore.svelte';
  import { voiceSettings } from '../stores/voiceSettingsStore.svelte';
  import { onMount } from 'svelte';

  const DETECTORS: { mode: VadMode; label: string }[] = [
    { mode: 'auto', label: 'Smart (Silero)' },
    { mode: 'rms', label: 'Basic (volume)' },
  ];
  let devices = $state<MediaDeviceInfo[]>([]);

  onMount(() => {
    void refreshDevices();
  });

  async function refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === 'audioinput',
      );
    } catch {
      devices = [];
    }
  }

  function setCaptureFloor(event: Event) {
    const value = Number((event.currentTarget as HTMLInputElement).value);
    voiceSettings.setCaptureFloorDb(value);
  }
</script>

<div class="setting-section">
  <div class="section-header">
    <span class="section-title">Voice detection</span>
    <p class="section-hint">How Nova decides that you started and finished speaking.</p>
  </div>

  <div class="toggle-group" role="group" aria-label="Voice detector">
    {#each DETECTORS as option (option.mode)}
      <button
        class="toggle-btn gesture-hoverable"
        class:active={callSettings.vadMode === option.mode}
        type="button"
        aria-pressed={callSettings.vadMode === option.mode}
        onclick={() => callSettings.setVadMode(option.mode)}
      >
        {option.label}
      </button>
    {/each}
  </div>
  <p class="mode-note">
    Smart detection runs on this computer in the desktop app and falls back to Basic automatically
    if it cannot start.
  </p>

  <div class="section-header">
    <span class="section-title">Interrupt Nova by speaking</span>
    <p class="section-hint">
      Best with headphones. On speakers, Nova's own voice can interrupt her.
    </p>
  </div>
  <div class="toggle-group" role="group" aria-label="Interrupt Nova by speaking">
    <button
      class="toggle-btn gesture-hoverable"
      class:active={!callSettings.bargeIn}
      type="button"
      aria-pressed={!callSettings.bargeIn}
      onclick={() => callSettings.setBargeIn(false)}
    >
      Off
    </button>
    <button
      class="toggle-btn gesture-hoverable"
      class:active={callSettings.bargeIn && callSettings.bargeInMode === 'classic'}
      type="button"
      aria-pressed={callSettings.bargeIn && callSettings.bargeInMode === 'classic'}
      onclick={() => callSettings.setBargeInMode('classic')}
    >
      Classic
    </button>
    <button
      class="toggle-btn gesture-hoverable"
      class:active={callSettings.bargeIn && callSettings.bargeInMode === 'smart'}
      type="button"
      aria-pressed={callSettings.bargeIn && callSettings.bargeInMode === 'smart'}
      onclick={() => callSettings.setBargeInMode('smart')}
    >
      Smart
    </button>
  </div>
  {#if callSettings.bargeIn && callSettings.vadMode === 'rms'}
    <p class="mode-note">
      Interrupting needs Smart detection. It stays off while Basic is selected.
    </p>
  {/if}
  {#if callSettings.bargeInMode === 'smart'}
    <button
      class="toggle-btn gesture-hoverable"
      class:active={callSettings.smartBargeInDryRun}
      type="button"
      aria-pressed={callSettings.smartBargeInDryRun}
      onclick={() => callSettings.setSmartBargeInDryRun(!callSettings.smartBargeInDryRun)}
    >
      Smart dry run
    </button>
  {/if}

  <div class="section-header">
    <span class="section-title">Capture Floor</span>
    <p class="section-hint">Ignore microphone audio below this level before VAD and STT.</p>
  </div>
  <label class="floor-control" for="capture-floor">
    <span>Manual threshold</span>
    <strong>{voiceSettings.captureFloorDb.toFixed(0)} dBFS</strong>
  </label>
  <input
    id="capture-floor"
    class="floor-slider"
    type="range"
    min="-90"
    max="-20"
    step="1"
    value={voiceSettings.captureFloorDb}
    oninput={setCaptureFloor}
    aria-label="Capture Floor threshold"
  />
  <div class="toggle-group" role="group" aria-label="Capture Floor calibration">
    <button
      class="toggle-btn gesture-hoverable"
      class:active={voiceSettings.captureFloorAuto}
      type="button"
      aria-pressed={voiceSettings.captureFloorAuto}
      onclick={() => voiceSettings.setCaptureFloorAuto(true)}
    >
      Auto
    </button>
    <button
      class="toggle-btn gesture-hoverable"
      class:active={!voiceSettings.captureFloorAuto}
      type="button"
      aria-pressed={!voiceSettings.captureFloorAuto}
      onclick={() => voiceSettings.setCaptureFloorAuto(false)}
    >
      Manual
    </button>
  </div>

  {#if devices.length > 0}
    <label class="device-control">
      <span>Microphone</span>
      <select
        value={voiceSettings.microphoneDeviceId}
        onchange={(event) =>
          voiceSettings.setMicrophoneDevice((event.currentTarget as HTMLSelectElement).value)}
      >
        <option value="">System default</option>
        {#each devices as device}
          <option value={device.deviceId}>
            {device.label || `Microphone ${device.deviceId.slice(0, 6)}`}
          </option>
        {/each}
      </select>
    </label>
  {/if}
  <label class="agc-control">
    <span>Automatic microphone gain</span>
    <input
      type="checkbox"
      checked={voiceSettings.autoGainControl}
      onchange={(event) =>
        voiceSettings.setAutoGainControl((event.currentTarget as HTMLInputElement).checked)}
    />
  </label>
</div>

<style>
  .setting-section {
    display: flex;
    flex-direction: column;
    gap: 15px;
    margin-top: 20px;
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

  .floor-control,
  .device-control,
  .agc-control {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: #d7fbff;
    font-size: 0.78rem;
  }

  .floor-slider,
  .device-control select {
    width: 100%;
  }

  .device-control select {
    max-width: 70%;
    border: 1px solid rgba(0, 243, 255, 0.35);
    border-radius: 4px;
    background: rgba(0, 243, 255, 0.05);
    color: #d7fbff;
    padding: 7px;
  }
</style>
