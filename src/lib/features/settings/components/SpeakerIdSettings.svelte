<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { voiceSettings } from '../stores/voiceSettingsStore.svelte';
  import {
    computeVadVoicedMs,
    isEnrollmentVoicedTimeEnough,
    speakerIdService,
    trimSilence,
    type SpeakerStatus,
  } from '$lib/features/voice/services/speakerIdService';
  import { vadAvailable, vadProcess, vadReset } from '$lib/features/voice/services/vadService';

  const SENTENCES = [
    'မင်္ဂလာပါ၊ my name is Nova.',
    'ဒီနေ့ I am ready to help.',
    'ကျွန်တော်/ကျွန်မ အသံကို စမ်းသပ်နေပါတယ်။',
    'Please remember my voice on this computer.',
  ];
  const MAX_RECORD_MS = 19_000;
  const MAX_TOTAL_AUDIO_MS = 19_000;
  const SAMPLE_RATE = 16_000;

  interface Clip {
    pcm: Float32Array;
    voicedMs: number;
    durationMs: number;
    sentence: string;
  }

  let status = $state<SpeakerStatus | null>(null);
  let statusError = $state('');
  let name = $state('');
  let clips = $state<Clip[]>([]);
  let recording = $state(false);
  let busy = $state(false);
  let takeError = $state('');
  let recorder: MediaRecorder | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;

  const totalVoicedMs = $derived(clips.reduce((sum, clip) => sum + clip.voicedMs, 0));
  const totalAudioMs = $derived(clips.reduce((sum, clip) => sum + clip.durationMs, 0));
  const currentSentence = $derived(SENTENCES[clips.length] ?? '');
  const canEnroll = $derived(
    name.trim().length > 0 &&
      clips.length >= 3 &&
      clips.length <= 4 &&
      isEnrollmentVoicedTimeEnough(totalVoicedMs) &&
      totalAudioMs <= MAX_TOTAL_AUDIO_MS,
  );

  onMount(() => void refreshStatus());

  async function refreshStatus() {
    try {
      status = await speakerIdService.status();
      statusError = '';
    } catch (error) {
      statusError = error instanceof Error ? error.message : String(error);
    }
  }

  function toggleSpeakerId() {
    voiceSettings.setSpeakerIdEnabled(!voiceSettings.speakerIdEnabled);
  }

  async function toggleRecording() {
    if (recording) {
      stopRecording();
      return;
    }
    if (busy || clips.length >= SENTENCES.length || !status?.modelInstalled) return;
    busy = true;
    takeError = '';
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: SAMPLE_RATE,
        },
      });
      if (destroyed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const chunks: Blob[] = [];
      const current = new MediaRecorder(stream);
      current.ondataavailable = (event) => chunks.push(event.data);
      current.onstop = () => {
        stream?.getTracks().forEach((track) => track.stop());
        void processTake(new Blob(chunks, { type: current.mimeType }));
      };
      current.start();
      recorder = current;
      recording = true;
      timer = setTimeout(stopRecording, MAX_RECORD_MS);
    } catch (error) {
      takeError = `Microphone error: ${error instanceof Error ? error.message : String(error)}`;
      stream?.getTracks().forEach((track) => track.stop());
    } finally {
      busy = false;
    }
  }

  function stopRecording() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    recording = false;
    if (recorder?.state === 'recording') recorder.stop();
  }

  async function processTake(blob: Blob) {
    if (destroyed) return;
    busy = true;
    try {
      const context = new AudioContext({ sampleRate: SAMPLE_RATE });
      try {
        const audio = await context.decodeAudioData(await blob.arrayBuffer());
        const source = audio.getChannelData(0).slice();
        const trimmed = trimSilence(source, audio.sampleRate);
        if (trimmed.pcm.length === 0) {
          takeError = 'No speech was detected. Please retry this take.';
          return;
        }
        if (!vadAvailable()) {
          takeError =
            'Silero VAD is unavailable in this setup view. Use a setup-screen VAD worker as the smallest alternative.';
          return;
        }
        await vadReset();
        const voicedMs = await computeVadVoicedMs(trimmed.pcm, vadProcess);
        const durationMs = Math.round((trimmed.pcm.length / SAMPLE_RATE) * 1000);
        if (totalAudioMs + durationMs > MAX_TOTAL_AUDIO_MS) {
          takeError =
            'This take would exceed the 20-second audio limit. Please retry with less audio.';
          return;
        }
        clips = [
          ...clips,
          {
            pcm: trimmed.pcm,
            voicedMs,
            durationMs,
            sentence: currentSentence,
          },
        ];
        takeError = '';
      } finally {
        await context.close();
      }
    } catch (error) {
      takeError = `Could not process this take: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      busy = false;
    }
  }

  async function enroll() {
    if (!canEnroll || busy) return;
    busy = true;
    takeError = '';
    try {
      const result = await speakerIdService.enroll(name.trim(), clips);
      if (result.ok) {
        clips = [];
        name = '';
        await refreshStatus();
      } else {
        takeError = result.reason ?? 'Enrollment was rejected. Please retry the last take.';
      }
    } catch (error) {
      takeError = `Enrollment failed: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      busy = false;
    }
  }

  function retryLastTake() {
    if (clips.length === 0) return;
    clips = clips.slice(0, -1);
    takeError = '';
  }

  async function deleteOwner() {
    busy = true;
    takeError = '';
    try {
      await speakerIdService.deleteOwner();
      clips = [];
      await refreshStatus();
    } catch (error) {
      takeError = `Could not delete the voice: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      busy = false;
    }
  }

  onDestroy(() => {
    destroyed = true;
    stopRecording();
  });
</script>

<div class="setting-section">
  <div class="section-header">
    <span class="section-title">Speaker ID</span>
    <p class="section-hint">
      Recognize the owner on this computer. Others are forgotten at call end.
    </p>
  </div>

  <button
    class="toggle-btn gesture-hoverable"
    class:active={voiceSettings.speakerIdEnabled}
    type="button"
    aria-pressed={voiceSettings.speakerIdEnabled}
    onclick={toggleSpeakerId}
  >
    {voiceSettings.speakerIdEnabled ? 'On' : 'Off'}
  </button>

  {#if statusError}
    <p class="error" role="status">{statusError}</p>
  {:else if status}
    <p class="model-status">
      Model: {status.modelInstalled ? 'installed' : 'not installed'}
    </p>
    {#if status.modelSha256}
      <details class="advanced-details">
        <summary>Advanced</summary>
        <p class="model-status">SHA-256: {status.modelSha256}</p>
      </details>
    {/if}
  {/if}

  {#if status?.ownerEnrolled}
    <p class="owner-status">Owner voice: {status.ownerName ?? 'enrolled'}</p>
    {#if status.needsReenroll}
      <p class="error">This voice profile needs to be enrolled again for the installed model.</p>
    {/if}
    <button class="delete-button" type="button" disabled={busy} onclick={deleteOwner}>
      Delete my voice
    </button>
  {:else if voiceSettings.speakerIdEnabled}
    <p class="privacy-note">Your profile stays on this computer.</p>
    {#if !status?.modelInstalled}
      <p class="error">Install Model A before setting up your voice.</p>
    {:else}
      <label>
        Owner name
        <input bind:value={name} maxlength="40" autocomplete="off" />
      </label>
      <p class="sentence">
        Read this mixed Burmese/English sentence:
        <strong>{currentSentence || 'All four takes are complete.'}</strong>
      </p>
      <div class="take-summary">
        Takes: {clips.length}/4 · voiced: {(totalVoicedMs / 1000).toFixed(1)}s · audio: {(
          totalAudioMs / 1000
        ).toFixed(1)}s
      </div>
      <div class="actions">
        <button
          class="record-button"
          type="button"
          disabled={busy || clips.length >= SENTENCES.length}
          onclick={toggleRecording}
        >
          {recording ? 'Stop take' : 'Record take'}
        </button>
        {#if clips.length > 0}
          <button class="retry-button" type="button" disabled={busy} onclick={retryLastTake}>
            Retry last take
          </button>
        {/if}
      </div>
      {#if takeError}
        <p class="error" role="status">{takeError}</p>
      {/if}
      <button class="enroll-button" type="button" disabled={!canEnroll || busy} onclick={enroll}>
        Save my voice
      </button>
      <p class="setup-hint">
        Use 3–4 takes and at least 15 seconds of voiced audio. The app stops before 20 seconds.
      </p>
    {/if}
  {/if}
</div>

<style>
  .setting-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .section-header {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .section-title {
    font-size: 0.9rem;
  }

  .section-hint,
  .privacy-note,
  .setup-hint,
  .model-status,
  .owner-status,
  .take-summary,
  .sentence {
    margin: 0;
    color: #b9c9d1;
  }

  .toggle-btn,
  .record-button,
  .retry-button,
  .enroll-button,
  .delete-button {
    padding: 8px 12px;
    border: 1px solid rgba(0, 243, 255, 0.35);
    background: rgba(0, 243, 255, 0.05);
    color: #dffcff;
    cursor: pointer;
  }

  .toggle-btn.active {
    border-color: #00f3ff;
    background: rgba(0, 243, 255, 0.15);
  }

  button:disabled {
    cursor: default;
    opacity: 0.5;
  }

  label {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  input {
    padding: 8px;
    border: 1px solid rgba(0, 243, 255, 0.35);
    background: rgba(0, 0, 0, 0.25);
    color: #fff;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .error {
    margin: 0;
    color: #ff9a9a;
  }
</style>
