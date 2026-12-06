<script lang="ts">
  import { onDestroy } from 'svelte';
  import { chatService } from '$lib/features/chat/services/chatService';
  import type { ConversationTurn } from '$lib/features/chat/services/geminiService';
  import { collectVoiceInput } from '../services/sttService';
  import { tts } from '../services/ttsService';
  import { VoiceActivityDetector } from '../services/voiceActivity';
  import ChatWindow from '$lib/features/chat/components/ChatWindow.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
  import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';
  import { logger } from '$lib/utils/logger';

  type CallPhase =
    'idle' | 'connecting' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'error';

  const WAVE_BARS = Array.from({ length: 36 }, (_, index) => ({
    index,
    height: 7 + ((index * 7) % 17),
    levelFactor: 1 + (index % 4),
  }));
  const SAMPLE_RATE = 16_000;

  let phase = $state<CallPhase>('idle');
  let audioLevel = $state(0);
  let errorMessage = $state('');
  let sttStatusNote = $state('');
  let messages = $state<ConversationTurn[]>([]);
  let conversationEl = $state<HTMLDivElement | null>(null);
  let userScrolledUp = $state(false);

  let history: ConversationTurn[] = [];
  let cloudFallbackActive = false;
  let microphone: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let detector: VoiceActivityDetector | null = null;
  let callGeneration = 0;
  let previousTtsErrorHandler: ((error: unknown) => void) | null = null;

  const phaseLabel = $derived(
    {
      idle: 'ခေါ်ဆိုမှု ရပ်ထားသည်',
      connecting: 'မိုက်ခရိုဖုန်း ချိတ်ဆက်နေသည်…',
      listening: 'နားထောင်နေသည် — စကားပြီး တိတ်ဆိတ်သွားလျှင် အလိုအလျောက် ပို့မည်',
      transcribing:
        voiceSettings.sttMode === 'cloud'
          ? 'အသံကို နားထောင်ပြီး အဖြေပြင်ဆင်နေသည်…'
          : 'စကားသံကို စာသားပြောင်းနေသည်…',
      thinking: 'Gemini ထံမှ အဖြေကို စောင့်နေသည်…',
      speaking: 'ပြန်လည်ပြောဆိုနေသည်…',
      error: 'မိုက်ခရိုဖုန်း ချိတ်ဆက်မရပါ',
    }[phase],
  );

  $effect(() => {
    if (uiState.isVoiceCallOpen) {
      void startCall();
    } else {
      stopCall();
    }
  });

  async function startCall(resetConversation = true) {
    const generation = ++callGeneration;
    phase = 'connecting';
    errorMessage = '';
    audioLevel = 0;
    cloudFallbackActive = false;
    if (resetConversation) {
      history = [];
      messages = [];
      userScrolledUp = false;
      sttStatusNote = '';
    }
    if (!previousTtsErrorHandler) {
      previousTtsErrorHandler = tts.onError;
      tts.onError = (error) => {
        logger.error('Phone call TTS failed', error);
        sttStatusNote = '';
        errorMessage = 'အသံဖြင့် ပြန်ဖတ်မရပါ။ ထပ်စမ်းကြည့်ပါ။';
      };
    }
    tts.stop();

    if (!navigator.mediaDevices?.getUserMedia) {
      phase = 'error';
      errorMessage = 'မိုက်ခရိုဖုန်း မရနိုင်ပါ။ ခွင့်ပြုချက်ကို စစ်ပါ။';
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
      logger.error('Phone call microphone setup failed', error);
      phase = 'error';
      errorMessage = 'မိုက်ခရိုဖုန်း ချိတ်ဆက်မရပါ။ ခွင့်ပြုချက်ကို စစ်ပြီး ထပ်စမ်းပါ။';
      releaseAudio();
    }
  }

  function isCurrentCall(generation: number): boolean {
    return generation === callGeneration && uiState.isVoiceCallOpen;
  }

  async function processUtterance(samples: Float32Array, sampleRate: number, generation: number) {
    phase = 'transcribing';
    errorMessage = '';
    try {
      const input = await collectVoiceInput(
        cloudFallbackActive ? 'local' : voiceSettings.sttMode,
        samples,
        sampleRate,
        history,
        (error) => {
          cloudFallbackActive = true;
          logger.warn('Cloud STT failed; using Local for this call', error);
          sttStatusNote = 'Cloud မရပါ — ဒီခေါ်ဆိုမှုအတွက် Local STT နဲ့ ဆက်လုပ်နေပါတယ်။';
        },
      );
      if (!isCurrentCall(generation)) return;
      if (input.kind === 'empty') {
        phase = 'listening';
        return;
      }

      const transcript = input.transcript;
      const cloudAnswer = input.kind === 'cloud' ? input.answer : null;
      messages = [
        ...messages,
        { role: 'user', text: transcript },
        { role: 'assistant', text: cloudAnswer ?? '' },
      ];
      const assistantIndex = messages.length - 1;
      let answer = cloudAnswer ?? '';
      if (cloudAnswer !== null) {
        phase = 'speaking';
        tts.push(cloudAnswer);
      } else {
        phase = 'thinking';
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
      }
      if (!isCurrentCall(generation)) return;

      await tts.flush();
      if (!isCurrentCall(generation)) return;

      if (answer.trim()) {
        history = [
          ...history,
          { role: 'user', text: transcript },
          { role: 'assistant', text: answer },
        ];
      } else {
        messages = messages.slice(0, -1);
        errorMessage = 'Gemini က အသံပြန်ဖတ်ရန် အဖြေမပေးခဲ့ပါ။';
      }
      detector?.reset();
      phase = 'listening';
    } catch (error) {
      if (!isCurrentCall(generation)) return;
      logger.error('Phone call processing failed', error);
      tts.stop();
      detector?.reset();
      sttStatusNote = '';
      errorMessage = isQuotaError(error)
        ? 'Gemini သုံးစွဲခွင့်ကန့်သတ်ချက် ပြည့်နေပါတယ်။ နောက်မှ ထပ်စမ်းပါ။'
        : 'စကားကို လုပ်ဆောင်မရပါ။ ပြန်ပြောပြီး ထပ်စမ်းပါ။';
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
      void context
        .close()
        .catch((error: unknown) =>
          console.error('Failed to close microphone audio context', error),
        );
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
    void startCall(false);
  }

  function handleConversationScroll() {
    if (!conversationEl) return;
    const atBottom =
      conversationEl.scrollHeight - conversationEl.scrollTop - conversationEl.clientHeight < 40;
    userScrolledUp = !atBottom;
  }

  function handleConversationWheel(event: WheelEvent) {
    if (!conversationEl) return;
    event.stopPropagation();
    const delta =
      event.deltaMode === 1
        ? event.deltaY * 20
        : event.deltaMode === 2
          ? event.deltaY * conversationEl.clientHeight
          : event.deltaY;
    conversationEl.scrollTop += delta;
    handleConversationScroll();
  }

  function isQuotaError(error: unknown): boolean {
    const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
    return (
      /(?:http\s*)429\b/.test(message) ||
      message.includes('quota') ||
      message.includes('resource_exhausted') ||
      message.includes('rate limit')
    );
  }

  $effect(() => {
    void messages;
    if (conversationEl && !userScrolledUp) {
      requestAnimationFrame(() => {
        if (conversationEl && !userScrolledUp) {
          conversationEl.scrollTop = conversationEl.scrollHeight;
        }
      });
    }
  });

  onDestroy(() => {
    stopCall();
  });
</script>

<ChatWindow title="PHONE" isVisible={uiState.isVoiceCallOpen} onClose={closeCall}>
  <section class="call-panel" aria-label="အသံဖြင့် စကားပြောမည်">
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
    <p class="stt-source">
      စာသားပြောင်းမှု: {voiceSettings.sttMode === 'cloud' ? 'Cloud' : 'Local'}
    </p>
    {#if sttStatusNote}
      <p class="stt-fallback" aria-live="polite">{sttStatusNote}</p>
    {/if}

    {#if errorMessage}
      <p class="call-error" role="alert">{errorMessage}</p>
    {/if}

    <div
      class="conversation"
      bind:this={conversationEl}
      onscroll={handleConversationScroll}
      onwheel={handleConversationWheel}
      aria-live="polite"
      aria-label="စကားပြောမှတ်တမ်း"
    >
      {#if messages.length === 0}
        <p class="call-hint">
          စကားတစ်ခွန်းပြောပြီး ခဏနားလိုက်ပါ — စာသားပြောင်း၊ Gemini ထံပို့ပြီး အသံဖြင့် ပြန်ဖြေပါမည်။
        </p>
      {/if}
      {#each messages as message, index (`${index}-${message.role}`)}
        <article class="message" class:user={message.role === 'user'}>
          <span class="message-role">{message.role === 'user' ? 'သင်' : 'NOVA'}</span>
          <p>{message.text || (phase === 'thinking' || phase === 'speaking' ? '…' : '')}</p>
        </article>
      {/each}
    </div>

    <footer class="call-footer">
      {#if phase === 'error' || phase === 'idle'}
        <button class="retry-button" type="button" onclick={retryCall}>ပြန်လည်ခေါ်ဆိုမည်</button>
      {:else}
        <button class="hangup-button" type="button" onclick={stopCall}>ခေါ်ဆိုမှု ရပ်မည်</button>
      {/if}
      <button class="close-button" type="button" onclick={closeCall}>ပိတ်မည်</button>
    </footer>
  </section>
</ChatWindow>

<style>
  .call-panel {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 6px 16px 16px;
    color: #d7fbff;
    font-family: 'SF Mono', 'Consolas', 'Courier New', monospace;
  }

  .retry-button,
  .hangup-button,
  .close-button {
    color: #d7fbff;
    font: inherit;
    cursor: pointer;
  }

  .waveform {
    flex: none;
    height: 64px;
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
    transition:
      transform 120ms ease,
      opacity 160ms ease;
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
    margin: 0;
    color: #00f3ff;
    text-align: center;
    font-size: 0.8rem;
  }

  .stt-source {
    margin: -6px 0 0;
    color: rgba(215, 251, 255, 0.55);
    text-align: center;
    font-size: 0.7rem;
  }

  .stt-fallback {
    margin: -4px 0 0;
    max-width: 100%;
    color: #ffd184;
    text-align: center;
    font-size: 0.72rem;
    line-height: 1.2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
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
    max-width: 100%;
    min-width: 0;
    padding: 10px 12px;
    color: #ffb7a8;
    background: rgba(255, 80, 65, 0.1);
    border: 1px solid rgba(255, 100, 80, 0.35);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 0.8rem;
  }

  .conversation {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 4px 2px;
    overflow-y: auto;
    overflow-x: hidden;
    user-select: text;
    -webkit-user-select: text;
    touch-action: pan-y;
    overscroll-behavior-y: contain;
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
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 2px;
  }

  .retry-button,
  .hangup-button,
  .close-button {
    width: min(100%, 240px);
    flex: none;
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

  .close-button {
    color: rgba(215, 251, 255, 0.75);
    border: 1px solid rgba(215, 251, 255, 0.25);
    background: rgba(215, 251, 255, 0.05);
  }
</style>
