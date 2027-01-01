<script lang="ts">
  import { devToolsAvailable } from '$lib/features/voice/services/devRecorder';
  import {
    replayOfflineWavs,
    SLR80_WAV_COUNT,
    type OfflineVadManifest,
  } from '$lib/features/voice/services/offlineVadReplay';
  import { vadAvailable, vadProcess, vadReset } from '$lib/features/voice/services/vadService';

  let selectedFiles = $state<File[]>([]);
  let running = $state(false);
  let progress = $state(0);
  let error = $state('');
  let manifest = $state<OfflineVadManifest | null>(null);

  function onFilesChanged(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    selectedFiles = Array.from(input.files ?? [])
      .filter((file) => file.name.toLowerCase().endsWith('.wav'))
      .sort((left, right) =>
        (left.webkitRelativePath || left.name).localeCompare(
          right.webkitRelativePath || right.name,
        ),
      );
    error = '';
    manifest = null;
    progress = 0;
  }

  async function runReplay() {
    if (running || selectedFiles.length !== SLR80_WAV_COUNT) return;
    if (!devToolsAvailable() || !vadAvailable()) {
      error = 'Offline VAD replay requires the Tauri development app.';
      return;
    }
    running = true;
    error = '';
    manifest = null;
    progress = 0;
    try {
      manifest = await replayOfflineWavs(
        selectedFiles,
        { reset: vadReset, infer: vadProcess },
        (completed) => {
          progress = completed;
        },
      );
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
    } finally {
      running = false;
    }
  }

  function downloadManifest() {
    if (!manifest) return;
    const payload = JSON.stringify({ generatedAt: new Date().toISOString(), ...manifest }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'slr80-runtime-vad-offline.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
</script>

<main class="replay-page">
  <a class="back-link" href="/">Back to Nova</a>
  <h1>SLR80 offline VAD replay</h1>
  <p>
    This isolated developer page replays the selected WAVs through the production
    <code>SileroVad</code> state machine and Tauri <code>vad_process</code>. It does not open the
    microphone, start Live Call, invoke STT, or write Dev Recorder sidecars.
  </p>
  <p>
    The baseline disables the capture floor, converts mono PCM16 at 48 kHz to normalized float32 at
    16 kHz using the documented deterministic resampler, and appends 580 ms of silence at EOF.
  </p>

  {#if !devToolsAvailable() || !vadAvailable()}
    <p class="error" role="alert">Open this page in the Tauri development app to run replay.</p>
  {/if}

  <label class="file-picker">
    <span>Select the SLR80 audio folder (expected {SLR80_WAV_COUNT} WAV files)</span>
    <input
      type="file"
      accept=".wav,audio/wav"
      multiple
      webkitdirectory
      onchange={onFilesChanged}
      disabled={running}
    />
  </label>
  <p class="status" role="status">
    Selected {selectedFiles.length}/{SLR80_WAV_COUNT} WAV files.
    {#if running}Processing {progress}/{selectedFiles.length}…{/if}
  </p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="actions">
    <button
      type="button"
      onclick={runReplay}
      disabled={running ||
        selectedFiles.length !== SLR80_WAV_COUNT ||
        !devToolsAvailable() ||
        !vadAvailable()}
    >
      {running ? 'Replaying…' : 'Run offline replay'}
    </button>
    {#if manifest}
      <button type="button" onclick={downloadManifest}>Download manifest</button>
    {/if}
  </div>

  {#if manifest}
    <section aria-live="polite">
      <h2>Replay results</h2>
      <p class="status">
        Attempted {manifest.attemptedFileCount}; succeeded {manifest.succeededFileCount}; failed
        {manifest.failedFileCount}.
      </p>
      <p class="status">
        Model SHA-256: <code>{manifest.model.sha256}</code>
      </p>
      {#if manifest.failedFileCount > 0}
        <ul class="errors">
          {#each manifest.files.filter((file) => file.status === 'failed') as file}
            <li><code>{file.relativePath}</code>: {file.errors.join('; ')}</li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</main>

<style>
  .replay-page {
    max-width: 860px;
    margin: 0 auto;
    padding: 32px;
    color: #e0e0e0;
    font-family: var(--font-ui);
    font-size: 16px;
    line-height: 1.5;
  }

  h1,
  h2 {
    color: #00f3ff;
  }

  code {
    overflow-wrap: anywhere;
  }

  .back-link {
    color: #7df9ff;
  }

  .file-picker {
    display: grid;
    gap: 8px;
    margin: 24px 0 8px;
  }

  .status {
    color: rgba(215, 251, 255, 0.75);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  button {
    padding: 8px 12px;
    border: 1px solid rgba(0, 243, 255, 0.45);
    border-radius: 4px;
    background: rgba(0, 243, 255, 0.08);
    color: #e0e0e0;
    cursor: pointer;
  }

  button:disabled {
    cursor: not-allowed;
    opacity: 0.55;
  }

  .error,
  .errors {
    color: #ff9a9a;
  }
</style>
