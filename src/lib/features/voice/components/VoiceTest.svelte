<!-- STT / TTS စမ်းသပ် panel (src/lib/features/voice/components/VoiceTest.svelte) -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { transcribePcm } from '../services/sttService';
  import { tts } from '../services/ttsService';

  /** Rust STT limit (voice_stt.rs MAX_SECONDS နဲ့ တူရမယ်) */
  const MAX_SECONDS = 20;
  const MAX_RECORD_MS = (MAX_SECONDS - 1) * 1000;

  let text = $state('မင်္ဂလာပါ။ ဒီနေ့ meeting ရှိတယ်။');
  let status = $state('');
  let recording = $state(false);
  let busy = $state(false);

  let recorder: MediaRecorder | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let destroyed = false;

  tts.onError = (error) => (status = `TTS error: ${error}`);

  async function toggleRecording() {
    if (recording) return stopRecording();
    tts.stop();
    busy = true; // mic ခွင့်တောင်းနေစဉ် ထပ်မနှိပ်ရ
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const release = () => stream.getTracks().forEach((track) => track.stop());
      if (destroyed) return release();
      const chunks: Blob[] = [];
      const current = new MediaRecorder(stream);
      current.ondataavailable = (event) => chunks.push(event.data);
      current.onstop = () => {
        release();
        if (!destroyed) void transcribe(new Blob(chunks, { type: current.mimeType }));
      };
      current.start();
      recorder = current;
      recording = true;
      status = 'နားထောင်နေပါတယ်…';
      timer = setTimeout(stopRecording, MAX_RECORD_MS);
    } catch (error) {
      status = `Mic error: ${error}`;
    } finally {
      busy = false;
    }
  }

  function stopRecording() {
    clearTimeout(timer);
    recording = false;
    if (recorder?.state === 'recording') recorder.stop();
  }

  async function transcribe(blob: Blob) {
    busy = true;
    status = 'စာသားပြောင်းနေပါတယ်…';
    // 16 kHz context က decode လုပ်ရင်း resample ပါ လုပ်ပေးတယ်
    const context = new AudioContext({ sampleRate: 16000 });
    try {
      const audio = await context.decodeAudioData(await blob.arrayBuffer());
      const started = performance.now();
      // timer နောက်ကျရင်တောင် limit မကျော်အောင်
      const samples = audio.getChannelData(0).subarray(0, MAX_SECONDS * audio.sampleRate);
      const result = await transcribePcm(samples, audio.sampleRate);
      const took = Math.round(performance.now() - started);
      if (result) text = result;
      status = result
        ? `STT: ${audio.duration.toFixed(1)}s audio → ${took} ms`
        : 'စာသား မရပါ (ထပ်ပြောကြည့်ပါ)';
    } catch (error) {
      status = `STT error: ${error}`;
    } finally {
      busy = false;
      await context.close();
    }
  }

  function speak() {
    status = '';
    tts.speak(text);
  }

  onDestroy(() => {
    destroyed = true;
    stopRecording();
    tts.stop();
  });
</script>

<section class="voice-test">
  <strong>Voice test</strong>
  <textarea bind:value={text} rows="3" aria-label="Voice test text"></textarea>
  <div class="actions">
    <button type="button" class="gesture-hoverable" onclick={toggleRecording} disabled={busy}>
      {recording ? 'ရပ်ပြီး စာပြောင်း' : 'အသံသွင်း'}
    </button>
    <button type="button" class="gesture-hoverable" onclick={speak} disabled={recording || busy}>
      ဖတ်ပါ
    </button>
    <button type="button" class="gesture-hoverable" onclick={() => tts.stop()}>အသံရပ်</button>
  </div>
  <p role="status">{status}</p>
</section>

<style>
  .voice-test {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 0;
    user-select: none;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    font: inherit;
    line-height: 1.8;
    user-select: text;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  button {
    padding: 6px 12px;
    font: inherit;
    cursor: pointer;
  }
  button:disabled {
    cursor: default;
    opacity: 0.5;
  }
  p {
    margin: 0;
    min-height: 1.8em;
    overflow-wrap: anywhere;
  }
</style>
