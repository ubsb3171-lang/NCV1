<script lang="ts">
  import { callSettings, type EarMode, type VadMode } from '../stores/callSettingsStore.svelte';
  import { voiceSettings } from '../stores/voiceSettingsStore.svelte';
  import { onDestroy, onMount } from 'svelte';
  import {
    MicLevelMeter,
    type CalibrationProgress,
  } from '$lib/features/voice/services/micLevelMeter';
  import type { CaptureCalibrationResult } from '$lib/features/voice/services/captureGate';
  import { captureFloorLive } from '$lib/features/voice/stores/captureFloorLive.svelte';
  import {
    devToolsAvailable,
    type DevRecorderTag,
    type DevRecorderLanguage,
  } from '$lib/features/voice/services/devRecorder';
  import {
    devRecorderSettings,
    setDevRecorderEnabled,
    setDevRecorderLanguage,
    setDevRecorderTag,
  } from '$lib/features/voice/stores/devRecorderSettings.svelte';

  const DETECTORS: { mode: VadMode; label: string }[] = [
    { mode: 'auto', label: 'Smart (Silero)' },
    { mode: 'rms', label: 'Basic (volume)' },
  ];
  const EAR_MODES: { mode: EarMode; label: string }[] = [
    { mode: 'off', label: 'Off' },
    { mode: 'shadow', label: 'Parallel' },
    { mode: 'on', label: 'On' },
  ];
  let devices = $state<MediaDeviceInfo[]>([]);
  let meterDb = $state(-120);
  let meterRunning = $state(false);
  let meterError = $state('');
  let actualAgc = $state<boolean | null>(null);
  let calibrating = $state(false);
  let calibrationPhase = $state<'ambient' | 'speech' | ''>('');
  let calibrationRemaining = $state(0);
  let calibrationResult = $state<CaptureCalibrationResult | null>(null);
  let calibrationError = $state('');
  let meter: MicLevelMeter | null = null;
  const devToolsEnabled = devToolsAvailable();
  let devRecorderEnabled = $derived(devRecorderSettings.enabled);
  let devRecorderTag = $derived<DevRecorderTag>(devRecorderSettings.tag);
  let devRecorderLanguage = $derived<DevRecorderLanguage>(devRecorderSettings.language);
  let showRecorderConfirmation = $state(false);
  let devRecorderSize = $state(0);

  onMount(() => {
    void refreshDevices();
    if (devToolsEnabled) void refreshDevRecorderStats();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
  });

  onDestroy(() => {
    if (typeof navigator !== 'undefined') {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    }
    void stopMeter();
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

  function makeMeter() {
    return new MicLevelMeter({
      deviceId: voiceSettings.microphoneDeviceId,
      autoGainControl: voiceSettings.autoGainControl,
    });
  }

  function updateMeter(reading: { windowDb: number }) {
    meterDb = reading.windowDb;
  }

  function syncActualAgc(instance: MicLevelMeter) {
    const actual = instance.actualAutoGainControl;
    actualAgc = actual;
    if (actual !== null && actual !== voiceSettings.autoGainControl) {
      voiceSettings.setAutoGainControl(actual);
    }
  }

  async function toggleMeter() {
    if (meterRunning) {
      await stopMeter();
      return;
    }
    meterError = '';
    const instance = makeMeter();
    meter = instance;
    try {
      await instance.start(updateMeter);
      syncActualAgc(instance);
      meterRunning = true;
    } catch (error) {
      meterError = error instanceof Error ? error.message : String(error);
      await stopMeter();
    }
  }

  async function stopMeter() {
    const instance = meter;
    meter = null;
    meterRunning = false;
    if (instance) await instance.stop();
  }

  async function calibrateCaptureFloor() {
    if (calibrating) return;
    await stopMeter();
    calibrationError = '';
    calibrationResult = null;
    calibrating = true;
    calibrationPhase = 'ambient';
    const instance = makeMeter();
    meter = instance;
    try {
      const result = await instance.calibrate((progress: CalibrationProgress) => {
        updateMeter(progress);
        calibrationPhase = progress.phase;
        const phaseDuration = progress.phase === 'ambient' ? 2_000 : 7_000;
        calibrationRemaining = Math.max(
          0,
          Math.ceil((phaseDuration - (progress.elapsedMs ?? 0)) / 1_000),
        );
      });
      syncActualAgc(instance);
      calibrationResult = result;
      if (result.ok && result.floorDb !== undefined) {
        voiceSettings.setCalibratedCaptureFloorDb(result.floorDb);
      }
    } catch (error) {
      calibrationError = error instanceof Error ? error.message : String(error);
    } finally {
      meter = null;
      await instance.stop();
      calibrating = false;
      calibrationPhase = '';
      calibrationRemaining = 0;
    }
  }

  function dbToPercent(db: number): number {
    return Math.min(100, Math.max(0, ((db + 70) / 60) * 100));
  }

  async function changeMicrophone(event: Event) {
    await stopMeter();
    voiceSettings.setMicrophoneDevice((event.currentTarget as HTMLSelectElement).value);
  }

  async function changeAgc(event: Event) {
    await stopMeter();
    voiceSettings.setAutoGainControl((event.currentTarget as HTMLInputElement).checked);
  }

  function toggleDevRecorder(event: Event) {
    const enabled = (event.currentTarget as HTMLInputElement).checked;
    if (enabled) {
      showRecorderConfirmation = true;
      (event.currentTarget as HTMLInputElement).checked = false;
      return;
    }
    showRecorderConfirmation = false;
    setDevRecorderEnabled(enabled);
  }

  function cancelRecorderConfirmation() {
    showRecorderConfirmation = false;
  }

  function confirmRecorderEnable() {
    setDevRecorderEnabled(true);
    showRecorderConfirmation = false;
  }

  function setDevTag(event: Event) {
    setDevRecorderTag((event.currentTarget as HTMLSelectElement).value as DevRecorderTag);
  }

  function setDevLanguage(event: Event) {
    setDevRecorderLanguage((event.currentTarget as HTMLSelectElement).value as DevRecorderLanguage);
  }

  async function openDevRecorderFolder() {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('dev_rec_open_dir');
  }

  async function deleteDevRecorder() {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('dev_rec_delete_all');
    await refreshDevRecorderStats();
  }

  async function refreshDevRecorderStats() {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const stats = await invoke<{ bytes: number }>('dev_rec_stats');
      devRecorderSize = stats.bytes;
    } catch {
      devRecorderSize = 0;
    }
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
    <span class="section-title">Hear everyone</span>
    <p class="section-hint">Idle listening routes speech based on its context.</p>
  </div>
  <div class="toggle-group" role="group" aria-label="Hear everyone">
    {#each EAR_MODES as option (option.mode)}
      <button
        class="toggle-btn gesture-hoverable"
        class:active={callSettings.earMode === option.mode}
        type="button"
        aria-pressed={callSettings.earMode === option.mode}
        onclick={() => callSettings.setEarMode(option.mode)}
      >
        {option.label}
      </button>
    {/each}
  </div>
  <details class="advanced-settings">
    <summary>Advanced</summary>
    <p class="mode-note">
      Shadow runs classification in parallel without changing replies or memory. Low-confidence
      decisions fail open so speech is not silently discarded. On stores confident unrelated speech
      in RAM and answers the rest.
    </p>
    <p class="section-hint">
      Diagnostics include dBFS levels, voice p10 measurements, and AGC (automatic microphone gain).
    </p>

    <div class="section-header">
      <span class="section-title">Capture Floor</span>
      <p class="section-hint">
        A microphone level threshold, not a distance measurement. Calibrate from your farthest
        intended speaking position.
      </p>
    </div>
    <label class="agc-control">
      <span>Enable Capture Floor gate</span>
      <input
        type="checkbox"
        checked={voiceSettings.captureFloorEnabled}
        disabled={voiceSettings.captureFloorCalibrationInvalidated}
        onchange={(event) =>
          voiceSettings.setCaptureFloorEnabled((event.currentTarget as HTMLInputElement).checked)}
      />
    </label>
    <label class="floor-control" for="capture-floor">
      <span>Farther ← → Closer</span>
      <strong>
        {captureFloorLive.inCall &&
        (voiceSettings.captureFloorAuto || voiceSettings.calibratedCaptureFloorDb !== null)
          ? captureFloorLive.effectiveDb.toFixed(0)
          : voiceSettings.captureFloorDb.toFixed(0)} dBFS
      </strong>
    </label>
    <input
      id="capture-floor"
      class="floor-slider"
      type="range"
      min="-70"
      max="-10"
      step="1"
      value={voiceSettings.captureFloorDb}
      disabled={voiceSettings.captureFloorAuto ||
        voiceSettings.calibratedCaptureFloorDb !== null ||
        calibrating}
      oninput={setCaptureFloor}
      aria-label="Farther to closer Capture Floor threshold"
    />
    <div class="toggle-group" role="group" aria-label="Capture Floor calibration">
      <button
        class="toggle-btn gesture-hoverable"
        class:active={voiceSettings.captureFloorAuto}
        type="button"
        aria-pressed={voiceSettings.captureFloorAuto}
        aria-label="Adaptive"
        onclick={() => voiceSettings.setCaptureFloorAuto(true)}
      >
        Adaptive
      </button>
      <button
        class="toggle-btn gesture-hoverable"
        class:active={!voiceSettings.captureFloorAuto &&
          voiceSettings.calibratedCaptureFloorDb !== null}
        type="button"
        aria-pressed={!voiceSettings.captureFloorAuto &&
          voiceSettings.calibratedCaptureFloorDb !== null}
        disabled={voiceSettings.calibratedCaptureFloorDb === null}
        onclick={() =>
          voiceSettings.setCalibratedCaptureFloorDb(voiceSettings.calibratedCaptureFloorDb)}
      >
        Calibrated
      </button>
      <button
        class="toggle-btn gesture-hoverable"
        class:active={!voiceSettings.captureFloorAuto &&
          voiceSettings.calibratedCaptureFloorDb === null}
        type="button"
        aria-pressed={!voiceSettings.captureFloorAuto &&
          voiceSettings.calibratedCaptureFloorDb === null}
        onclick={() => voiceSettings.setCaptureFloorAuto(false)}
      >
        Manual
      </button>
    </div>
    <p class="mode-note">
      Adaptive follows room noise and is not a distance setting. Calibrated keeps your far-position
      distance floor and raises it automatically if the room gets noisier. Manual is a fixed level.
    </p>
    {#if captureFloorLive.inCall}
      <p class="live-floor-readout" role="status">
        Now: floor {captureFloorLive.effectiveDb.toFixed(1)} dBFS · room {captureFloorLive.noiseDb.toFixed(
          1,
        )} dBFS
      </p>
    {:else}
      <p class="live-floor-readout" role="status">Not in a call</p>
    {/if}
    {#if voiceSettings.captureFloorCalibrationInvalidated}
      <p class="calibration-warning" role="status">
        Microphone or AGC changed. Recalibrate before enabling the floor again.
      </p>
    {/if}
    <p class="section-hint">
      Stay quiet for 2 seconds, then speak naturally for 5 seconds from your farthest intended
      position.
    </p>
    <button
      class="toggle-btn gesture-hoverable"
      type="button"
      disabled={calibrating}
      onclick={calibrateCaptureFloor}
    >
      {#if calibrating}
        {calibrationPhase === 'ambient' ? 'Room silence' : 'Speak from far position'} · {calibrationRemaining}s
      {:else}
        Calibrate
      {/if}
    </button>
    {#if calibrationResult?.ok}
      <p class="calibration-result" role="status">
        Floor {calibrationResult.floorDb} dBFS · voice p10 {calibrationResult.voicedP10Db?.toFixed(
          1,
        )}
        / median {calibrationResult.voicedMedianDb?.toFixed(1)} dBFS · room {calibrationResult.ambientDb?.toFixed(
          1,
        )}
        dBFS
      </p>
      {#if calibrationResult.reason === 'too-noisy'}
        <p class="calibration-warning" role="alert">
          Room noise is close to your calibrated speech level. Reduce the noise or move farther from
          the microphone and recalibrate.
        </p>
      {/if}
    {:else if calibrationResult && !calibrationResult.ok}
      <p class="calibration-warning" role="alert">
        Calibration could not find enough speech above room noise. Try again and speak continuously.
      </p>
    {/if}
    {#if calibrationError}
      <p class="calibration-warning" role="alert">{calibrationError}</p>
    {/if}

    <div class="level-meter" role="img" aria-label="Live microphone level and Capture Floor marker">
      <span class="level-meter-fill" style={`width: ${dbToPercent(meterDb)}%`}></span>
      {#if voiceSettings.captureFloorEnabled && !voiceSettings.captureFloorCalibrationInvalidated}
        <span
          class="level-meter-floor"
          style={`left: ${dbToPercent(voiceSettings.captureFloorDb)}%`}
        ></span>
      {/if}
    </div>
    <p class="meter-status" role="status">
      {meterRunning || calibrating ? `${meterDb.toFixed(1)} dBFS` : 'Mic meter stopped'}
      ·
      {#if !voiceSettings.captureFloorEnabled}
        gate off
      {:else if voiceSettings.captureFloorCalibrationInvalidated}
        recalibration required
      {:else if meterDb >= voiceSettings.captureFloorDb}
        would be captured
      {:else}
        would be ignored
      {/if}
      · AGC {(actualAgc ?? voiceSettings.autoGainControl) ? 'on' : 'off'}
    </p>
    {#if meterError}
      <p class="calibration-warning" role="alert">{meterError}</p>
    {/if}
    <button
      class="toggle-btn gesture-hoverable"
      type="button"
      disabled={calibrating}
      onclick={toggleMeter}
    >
      {meterRunning ? 'Stop live mic meter' : 'Start live mic meter'}
    </button>

    {#if devices.length > 0}
      <label class="device-control">
        <span>Microphone</span>
        <select value={voiceSettings.microphoneDeviceId} onchange={changeMicrophone}>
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
      <span>
        Automatic microphone gain
        <small
          >AGC equalizes near/far loudness. Turn it off and recalibrate when using Capture Floor.</small
        >
      </span>
      <input
        type="checkbox"
        checked={voiceSettings.autoGainControl}
        disabled={calibrating}
        onchange={changeAgc}
      />
    </label>
  </details>
  {#if devToolsEnabled}
    <div class="section-header">
      <span class="section-title">Developer</span>
      <p class="section-hint">Local-only VAD replay and microphone recordings for debugging.</p>
    </div>
    <a class="toggle-btn offline-replay-link" href="/d1-vad-replay">
      Replay SLR80 through production VAD
    </a>
    <label class="agc-control">
      <span>Dev recorder</span>
      <input type="checkbox" checked={devRecorderEnabled} onchange={toggleDevRecorder} />
    </label>
    {#if showRecorderConfirmation}
      <div
        class="recorder-confirmation"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="recorder-confirmation-title"
        aria-describedby="recorder-confirmation-copy"
      >
        <strong id="recorder-confirmation-title">Confirm local voice recording</strong>
        <p id="recorder-confirmation-copy">
          Records every voice the microphone picks up during calls, including other people, to a
          folder on this computer until you turn it off. Tell everyone in the room. Nothing is
          uploaded.
        </p>
        <div class="toggle-group">
          <button
            class="toggle-btn gesture-hoverable"
            type="button"
            onclick={cancelRecorderConfirmation}
          >
            Cancel
          </button>
          <button
            class="toggle-btn gesture-hoverable"
            type="button"
            onclick={confirmRecorderEnable}
          >
            Start recording
          </button>
        </div>
      </div>
    {/if}
    {#if devRecorderEnabled}
      <p class="calibration-warning">
        REC is active. Every microphone utterance is recorded locally until you turn it off.
      </p>
      <label class="device-control">
        <span>Tag</span>
        <select value={devRecorderTag} onchange={setDevTag}>
          <option>Owner</option>
          <option>Other person</option>
          <option>TV-media</option>
          <option>Nova speaking</option>
          <option>Unknown</option>
        </select>
      </label>
      <label class="device-control">
        <span>Language</span>
        <select value={devRecorderLanguage} onchange={setDevLanguage}>
          <option>Burmese</option>
          <option>English</option>
          <option>Mixed</option>
          <option>n-a</option>
        </select>
      </label>
      <div class="toggle-group">
        <button class="toggle-btn gesture-hoverable" type="button" onclick={openDevRecorderFolder}
          >Open folder</button
        >
        <button class="toggle-btn gesture-hoverable" type="button" onclick={deleteDevRecorder}
          >Delete all recordings</button
        >
      </div>
      <p class="meter-status">Size: {(devRecorderSize / 1024 / 1024).toFixed(1)} MB</p>
    {/if}
  {/if}
</div>

<style>
  .setting-section {
    display: flex;
    flex-direction: column;
    gap: 15px;
  }

  .advanced-settings {
    display: flex;
    flex-direction: column;
    gap: 15px;
    border-top: 1px solid rgba(0, 243, 255, 0.18);
    padding-top: 12px;
  }

  .advanced-settings summary {
    color: rgba(215, 251, 255, 0.75);
    cursor: pointer;
    font-size: 0.78rem;
    margin-top: 20px;
  }

  .section-header {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .recorder-confirmation {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border: 1px solid rgba(0, 243, 255, 0.55);
    background: rgba(0, 16, 20, 0.96);
  }

  .recorder-confirmation p {
    margin: 0;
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

  .offline-replay-link {
    flex: none;
    width: fit-content;
    color: #00f3ff;
    text-decoration: none;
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
  .live-floor-readout {
    margin: 0;
    color: #d7fbff;
    font-size: 0.72rem;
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

  .agc-control small {
    display: block;
    margin-top: 4px;
    color: rgba(215, 251, 255, 0.62);
    font-size: 0.68rem;
    line-height: 1.4;
  }

  .level-meter {
    position: relative;
    height: 12px;
    overflow: hidden;
    border: 1px solid rgba(0, 243, 255, 0.4);
    border-radius: 6px;
    background: rgba(0, 243, 255, 0.08);
  }

  .level-meter-fill {
    position: absolute;
    inset: 0 auto 0 0;
    background: linear-gradient(90deg, #00a7af, #00f3ff);
    transition: width 80ms linear;
  }

  .level-meter-floor {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 2px;
    background: #ffca67;
    box-shadow: 0 0 5px #ffca67;
  }

  .meter-status,
  .calibration-result,
  .calibration-warning {
    margin: 0;
    font-size: 0.72rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .meter-status,
  .calibration-result {
    color: #d7fbff;
  }

  .calibration-warning {
    color: #ffd28b;
  }

  .floor-slider:disabled {
    opacity: 0.55;
  }
</style>
