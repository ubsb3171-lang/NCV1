<script lang="ts">
  import { onDestroy } from 'svelte';
  import { chatService } from '$lib/features/chat/services/chatService';
  import type { ConversationTurn } from '$lib/features/chat/services/geminiService';
  import { transcribePcm } from '../services/sttService';
  import { tts } from '../services/ttsService';
  import { VoiceActivityDetector } from '../services/voiceActivity';
  import { uiState } from '$lib/stores/uiStore.svelte';

  type CallPhase = 'idle' | 'connecting' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'error';

  const WAVE_BARS = Array.from({ length: 36 }, (_, index) => ({
    index,
    height: 7 + ((index * 7) % 17),
    levelFactor: 1 + (index % 4),
  }));
  const SAMPLE_RATE = 16_000;

  let phase = $state<CallPhase>('idle');
  let audioLevel = $state(0);
  let errorMessage = $state('');
  let messages = $state<ConversationTurn[]>([]);

  let history: ConversationTurn[] = [];
  let microphone: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let detector: VoiceActivityDetector | null = null;
  let callGeneration = 0;
  let previousTtsErrorHandler: ((error: unknown) => void) | null = null;

  const phaseLabel = $derived(
    ({
      idle: 'ခေါ်ဆိုမှု ပိတ်ထားသည်',
      connecting: 'မိုက်ခရိုဖုန်း ချိတ်ဆက်နေသည်…',
      listening: 'နားထောင်နေသည် — စကားပြီး တိတ်ဆိတ်သွားလျှင် အလိုအလျောက် ပို့မည်',
      transcribing: 'စကားသံကို စာသားပြောင်းနေသည်…',
      thinking: 'Gemini ထံမှ အဖြေကို စောင့်နေသည်…',
      speaking: 'ပြန်လည်ပြောဆိုနေသည်…',
      error: 'မိုက်ခရိုဖုန်း ချိတ်ဆက်မရပါ',
    })[phase],
  );

  $effect(() => {
    if (uiState.isVoiceCallOpen) {
      void startCall();
    } else {
      stopCall();
    }
  });

  async function startCall() {
    const generation = ++callGeneration;
    phase = 'connecting';
    errorMessage = '';
    audioLevel = 0;
    history = [];
    messages = [];
    if (!previousTtsErrorHandler) {
      previousTtsErrorHandler = tts.onError;
      tts.onError = (error) => {
        errorMessage = `TTS: ${errorText(error)}`;
      };
    }
    tts.stop();

    if (!navigator.mediaDevices?.getUserMedia) {
      phase = 'error';
      errorMessage = 'ဒီစက်မှာ microphone access မရနိုင်ပါ။';
      return;
    }

    try {
      const context = new AudioContext({ sampleRate: SAMPLE_RATE });
      audioContext = context;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: SAMPLE_RATE,
        },
      });
      if (!isCurrentCall(generation)) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      microphone = stream;

      await context.resume();
      if (!isCurrentCall(generation)) return;

      detector = new VoiceActivityDetector(context.sampleRate);
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(4096, 1, 1);
      silentGain = context.createGain();
      silentGain.gain.value = 0;
      processor.onaudioprocess = (event) => {
        const samples = event.inputBuffer.getChannelData(0);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        audioLevel = Math.min(1, Math.sqrt(energy / samples.length) * 10);

        if (phase !== 'listening' || !detector) return;
        const utterance = detector.push(samples);
        if (utterance) {
          detector.reset();
          audioLevel = 0;
          void processUtterance(utterance, context.sampleRate, generation);
        }
      };
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(context.destination);
      phase = 'listening';
    } catch (error) {
      if (!isCurrentCall(generation)) return;
      phase = 'error';
      errorMessage = errorText(error);
      releaseAudio();
    }
  }

  function isCurrentCall(generation: number): boolean {
    return generation === callGeneration && uiState.isVoiceCallOpen;
  }

  async function processUtterance(samples: Float32Array, sampleRate: number, generation: number) {
    phase = 'transcribing';
    try {
      const transcript = (await transcribePcm(samples, sampleRate)).trim();
      if (!isCurrentCall(generation)) return;
      if (!transcript) {
        phase = 'listening';
        return;
      }

      messages = [...messages, { role: 'user', text: transcript }, { role: 'assistant', text: '' }];
      const assistantIndex = messages.length - 1;
      let answer = '';
      phase = 'thinking';
      errorMessage = '';

      await chatService.sendMessageStream(
        transcript,
        (chunk) => {
          if (!isCurrentCall(generation)) return;
          answer += chunk;
          messages = messages.map((message, index) =>
            index === assistantIndex ? { role: 'assistant', text: answer } : message,
          );
          if (chunk.trim()) {
            phase = 'speaking';
            tts.push(chunk);
          }
        },
        history,
      );
      if (!isCurrentCall(generation)) return;

      await tts.flush();
      if (!isCurrentCall(generation)) return;

      if (answer.trim()) {
        history = [...history, { role: 'user', text: transcript }, { role: 'assistant', text: answer }];
      } else {
        messages = messages.slice(0, -1);
        errorMessage = 'Gemini က အသံပြန်ဖတ်ရန် အဖြေမပေးခဲ့ပါ။';
      }
      detector?.reset();
      phase = 'listening';
    } catch (error) {
      if (!isCurrentCall(generation)) return;
      tts.stop();
      detector?.reset();
      errorMessage = errorText(error);
      phase = 'listening';
    }
  }

  function releaseAudio() {
    if (processor) {
      processor.onaudioprocess = null;
      processor.disconnect();
      processor = null;
    }
    source?.disconnect();
    source = null;
    silentGain?.disconnect();
    silentGain = null;
    microphone?.getTracks().forEach((track) => track.stop());
    microphone = null;
    detector?.reset();
    detector = null;
    const context = audioContext;
    audioContext = null;
    if (context && context.state !== 'closed') {
      void context.close().catch((error: unknown) => console.error('Failed to close microphone audio context', error));
    }
  }

  function stopCall() {
    callGeneration += 1;
    tts.stop();
    if (previousTtsErrorHandler) {
      tts.onError = previousTtsErrorHandler;
      previousTtsErrorHandler = null;
    }
    releaseAudio();
    audioLevel = 0;
    phase = 'idle';
  }

  function closeCall() {
    uiState.toggleVoiceCall();
  }

  function retryCall() {
    void startCall();
  }

  function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  onDestroy(() => {
    stopCall();
  });
</script>

{#if uiState.isVoiceCallOpen}
  <div
    class="call-backdrop"
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget) closeCall();
    }}
  >
    <dialog
      open
      class="call-window"
      aria-labelledby="call-title"
      aria-modal="true"
    >
      <header class="call-header">
        <div>
          <p class="eyebrow">NOVA // VOICE LINK</p>
          <h1 id="call-title">အသံဖြင့် စကားပြောမယ်</h1>
        </div>
        <button class="close-button" type="button" aria-label="ခေါ်ဆိုမှု ပိတ်မည်" onclick={closeCall}>
          ×
        </button>
      </header>

      <div
        class="waveform"
        class:listening={phase === 'listening'}
        class:speaking={phase === 'speaking'}
        class:thinking={phase === 'thinking' || phase === 'transcribing'}
        style={`--audio-level: ${audioLevel}`}
        role="img"
        aria-label={phaseLabel}
      >
        {#each WAVE_BARS as bar}
          <span
            style={`--bar-index: ${bar.index}; --bar-height: ${bar.height}px; --level-factor: ${bar.levelFactor}`}
          ></span>
        {/each}
      </div>

      <p class="phase-label" role="status" aria-live="polite">{phaseLabel}</p>
      <p class="call-hint">
        စကားတစ်ခွန်းပြောပြီး ခဏနားလိုက်ပါ — စာသားပြောင်း၊ Gemini ထံပို့ပြီး အသံဖြင့် ပြန်ဖြေပါမည်။
      </p>

      {#if errorMessage}
        <p class="call-error" role="alert">{errorMessage}</p>
      {/if}

      <div class="conversation" aria-live="polite" aria-label="စကားပြောမှတ်တမ်း">
        {#each messages as message, index (`${index}-${message.role}`)}
          <article class="message" class:user={message.role === 'user'}>
            <span class="message-role">{message.role === 'user' ? 'သင်' : 'NOVA'}</span>
            <p>{message.text || (phase === 'thinking' || phase === 'speaking' ? '…' : '')}</p>
          </article>
        {/each}
      </div>

      <footer class="call-footer">
        {#if phase === 'error'}
          <button class="retry-button" type="button" onclick={retryCall}>မိုက်ခရိုဖုန်း ပြန်ချိတ်မည်</button>
        {/if}
        <button class="hangup-button" type="button" onclick={closeCall}>
          ခေါ်ဆိုမှု ရပ်မည်
        </button>
      </footer>
    </dialog>
  </div>
{/if}

<style>
  .call-backdrop {
    position: fixed;
    inset: 0;
    z-index: 2000;
    display: grid;
    place-items: center;
    padding: 20px;
    background: rgba(2, 8, 14, 0.76);
    backdrop-filter: blur(8px);
  }

  .call-window {
    margin: auto;
    width: min(520px, 100%);
    max-height: min(760px, 92vh);
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px;
    overflow: hidden;
    color: #d7fbff;
    font-family: 'SF Mono', 'Consolas', 'Courier New', monospace;
    background: linear-gradient(155deg, rgba(7, 27, 38, 0.98), rgba(3, 10, 19, 0.98));
    border: 1px solid rgba(0, 243, 255, 0.6);
    box-shadow: 0 0 36px rgba(0, 243, 255, 0.18), inset 0 0 28px rgba(0, 243, 255, 0.04);
    clip-path: polygon(0 0, calc(100% - 22px) 0, 100% 22px, 100% 100%, 22px 100%, 0 calc(100% - 22px));
  }

  .call-header,
  .call-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .eyebrow {
    margin: 0 0 6px;
    color: rgba(0, 243, 255, 0.62);
    font-size: 0.68rem;
    letter-spacing: 0.2em;
  }

  h1 {
    margin: 0;
    color: #e7fdff;
    font-size: clamp(1.05rem, 3vw, 1.35rem);
    font-weight: 500;
  }

  .close-button,
  .retry-button,
  .hangup-button {
    color: #d7fbff;
    font: inherit;
    cursor: pointer;
  }

  .close-button {
    width: 36px;
    height: 36px;
    border: 1px solid rgba(0, 243, 255, 0.24);
    border-radius: 50%;
    background: transparent;
    font-size: 1.4rem;
  }

  .waveform {
    height: 100px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    color: #00f3ff;
  }

  .waveform span {
    width: 3px;
    height: var(--bar-height);
    border-radius: 4px;
    background: currentColor;
    opacity: 0.55;
    transform: scaleY(calc(0.6 + var(--audio-level) * var(--level-factor)));
    transition: transform 120ms ease, opacity 160ms ease;
  }

  .waveform.listening span {
    opacity: 0.45;
  }

  .waveform.speaking {
    color: #a4ffcf;
  }

  .waveform.speaking span,
  .waveform.thinking span {
    animation: call-wave 650ms ease-in-out infinite alternate;
    animation-delay: calc(var(--bar-index) * -28ms);
  }

  @keyframes call-wave {
    from {
      transform: scaleY(0.45);
      opacity: 0.4;
    }
    to {
      transform: scaleY(1.65);
      opacity: 1;
    }
  }

  .phase-label {
    margin: -8px 0 0;
    color: #00f3ff;
    text-align: center;
    font-size: 0.88rem;
  }

  .call-hint {
    margin: 0;
    color: rgba(215, 251, 255, 0.6);
    text-align: center;
    font-size: 0.76rem;
    line-height: 1.7;
  }

  .call-error {
    margin: 0;
    padding: 10px 12px;
    color: #ffb7a8;
    background: rgba(255, 80, 65, 0.1);
    border: 1px solid rgba(255, 100, 80, 0.35);
    overflow-wrap: anywhere;
    font-size: 0.8rem;
  }

  .conversation {
    min-height: 90px;
    max-height: 230px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 4px 2px;
    overflow-y: auto;
  }

  .message {
    align-self: flex-start;
    max-width: 90%;
    padding: 9px 12px;
    background: rgba(0, 243, 255, 0.07);
    border-left: 2px solid rgba(0, 243, 255, 0.6);
    overflow-wrap: anywhere;
  }

  .message.user {
    align-self: flex-end;
    background: rgba(164, 255, 207, 0.07);
    border-left: 0;
    border-right: 2px solid rgba(164, 255, 207, 0.7);
  }

  .message-role {
    color: rgba(0, 243, 255, 0.7);
    font-size: 0.65rem;
    letter-spacing: 0.1em;
  }

  .message p {
    margin: 4px 0 0;
    white-space: pre-wrap;
    line-height: 1.55;
    font-size: 0.84rem;
  }

  .call-footer {
    justify-content: center;
    flex-wrap: wrap;
    padding-top: 4px;
  }

  .retry-button,
  .hangup-button {
    min-height: 42px;
    padding: 0 20px;
    border-radius: 22px;
  }

  .retry-button {
    color: #00f3ff;
    border: 1px solid rgba(0, 243, 255, 0.5);
    background: rgba(0, 243, 255, 0.08);
  }

  .hangup-button {
    color: #fff;
    border: 1px solid rgba(255, 100, 80, 0.7);
    background: rgba(210, 55, 45, 0.75);
  }

  @media (max-width: 480px) {
    .call-window {
      padding: 18px 16px;
    }

    .waveform {
      gap: 3px;
    }

    .waveform span {
      width: 2px;
    }
  }
</style>
