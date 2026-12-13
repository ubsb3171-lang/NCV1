<script lang="ts">
  import { onDestroy } from 'svelte';
  import { chatService } from '$lib/features/chat/services/chatService';
  import type { ConversationTurn } from '$lib/features/chat/services/geminiService';
  import { resetCloudStt, speechToText, speechToTextFallback } from '../services/speechToText';
  import { createDirectAudio, DirectAudioError } from '../services/directAudio';
  import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';
  import { tts } from '../services/ttsService';
  import { VoiceActivityDetector } from '../services/voiceActivity';
  import { createTurnManager } from '../services/turnManager';
  import { count, mark, since } from '../services/callMetrics';
  import { SileroVad, type VadFrameInfo } from '../services/sileroVad';
  import { BargeInPolicy } from '../services/bargeInPolicy';
  import { vadAvailable, vadProcess, vadReset } from '../services/vadService';
  import {
    actionOnSpeechStart,
    concatPcm,
    heardText,
    mergeTranscripts,
    shouldFeedVad,
    trimTrailingSilence,
    type CallPhase,
  } from '../services/callFlow';
  import { callSettings } from '$lib/features/settings/stores/callSettingsStore.svelte';
  import ChatWindow from '$lib/features/chat/components/ChatWindow.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';

  const WAVE_BARS = Array.from({ length: 36 }, (_, index) => ({
    index,
    height: 7 + ((index * 7) % 17),
    levelFactor: 1 + (index % 4),
  }));
  const SAMPLE_RATE = 16_000;
  /** Nova's volume while a possible interruption is being confirmed. */
  const DUCK_VOLUME = 0.25;
  /** Phone only: short spoken-style answers. Sent as the 3rd (systemPrompt) argument; Chat is unaffected. */
  const PHONE_SYSTEM_PROMPT =
    'You are in a live voice phone call. Reply in the same language the user speaks. ' +
    'Keep answers short and conversational (one to three sentences) unless asked for detail. ' +
    'Write plain spoken text only: no Markdown, no bullet lists, no headings, no emoji, no code blocks. ' +
    'If the user continues or corrects an earlier message that was not answered yet, answer the combined request.';

  let phase = $state<CallPhase>('idle');
  let audioLevel = $state(0);
  let errorMessage = $state('');
  let messages = $state<ConversationTurn[]>([]);
  let conversationEl = $state<HTMLDivElement | null>(null);
  let userScrolledUp = $state(false);

  let history: ConversationTurn[] = [];
  let microphone: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let silentGain: GainNode | null = null;
  let detector: VoiceActivityDetector | null = null;
  // Silero (desktop only). When it is not running, the RMS detector above behaves exactly as before.
  let silero: SileroVad | null = null;
  const bargePolicy = new BargeInPolicy();
  let callGeneration = 0;
  // Per-turn bookkeeping for merging utterances and for barge-in.
  let carryAudio: Float32Array | null = null;
  let carryText = '';
  let inflightPcm: Float32Array | null = null;
  let turnTranscript = '';
  let turnAssistantIndex = -1;
  let startedSentences: string[] = [];
  let previousOnSentence: typeof tts.onSentence = null;
  let sentenceHooked = false;
  const turns = createTurnManager();
  // Cloud mode: the audio goes to Gemini once and the transcript + answer come back together.
  const directAudio = createDirectAudio({
    send: (message, onChunk, turnHistory, options) =>
      chatService.sendMessageStream(message, onChunk, turnHistory, options),
  });
  let previousTtsErrorHandler: ((error: unknown) => void) | null = null;

  const phaseLabel = $derived(
    {
      idle: 'ခေါ်ဆိုမှု ရပ်ထားသည်',
      connecting: 'မိုက်ခရိုဖုန်း ချိတ်ဆက်နေသည်…',
      listening: 'နားထောင်နေသည် — စကားပြီး တိတ်ဆိတ်သွားလျှင် အလိုအလျောက် ပို့မည်',
      transcribing: 'စကားသံကို စာသားပြောင်းနေသည်…',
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
    resetCloudStt();
    directAudio.reset();
    phase = 'connecting';
    errorMessage = '';
    audioLevel = 0;
    if (resetConversation) {
      history = [];
      messages = [];
      userScrolledUp = false;
    }
    if (!previousTtsErrorHandler) {
      previousTtsErrorHandler = tts.onError;
      tts.onError = (error) => {
        errorMessage = `TTS: ${errorText(error)}`;
      };
    }
    carryAudio = null;
    carryText = '';
    inflightPcm = null;
    startedSentences = [];
    bargePolicy.reset();
    if (!sentenceHooked) {
      previousOnSentence = tts.onSentence;
      sentenceHooked = true;
    }
    tts.onSentence = (event) => {
      if (event.type === 'start') startedSentences.push(event.text);
    };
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
      silero = await startSilero(context.sampleRate, generation);
      if (!isCurrentCall(generation)) return;
      source = context.createMediaStreamSource(stream);
      silentGain = context.createGain();
      silentGain.gain.value = 0;

      // AudioWorklet (low latency, off the main thread) when available; otherwise the previous ScriptProcessor.
      let usingWorklet = false;
      if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          await context.audioWorklet.addModule('/worklets/capture.js');
          if (!isCurrentCall(generation)) return;
          const node = new AudioWorkletNode(context, 'nova-capture', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          node.port.onmessage = (event: MessageEvent<Float32Array>) => {
            if (isCurrentCall(generation))
              handleSamples(event.data, context.sampleRate, generation);
          };
          workletNode = node;
          source.connect(node);
          node.connect(silentGain);
          usingWorklet = true;
        } catch (error) {
          console.warn('AudioWorklet unavailable, using ScriptProcessor', error);
        }
      }
      if (!usingWorklet) {
        processor = context.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          handleSamples(event.inputBuffer.getChannelData(0), context.sampleRate, generation);
        };
        source.connect(processor);
        processor.connect(silentGain);
      }
      silentGain.connect(context.destination);
      phase = 'listening';
    } catch (error) {
      if (!isCurrentCall(generation)) return;
      phase = 'error';
      errorMessage = errorText(error);
      releaseAudio();
    }
  }

  /** Silero needs the desktop app, 16 kHz audio and a loadable model; any failure means "use RMS". */
  async function startSilero(sampleRate: number, generation: number): Promise<SileroVad | null> {
    if (callSettings.vadMode !== 'auto' || !vadAvailable() || sampleRate !== SAMPLE_RATE)
      return null;
    try {
      await vadReset(); // also proves the model is loaded
    } catch (error) {
      console.warn('Silero VAD unavailable, using RMS detector', error);
      return null;
    }
    return new SileroVad({
      infer: vadProcess,
      resetModel: vadReset,
      onSpeechStart: () => {
        if (isCurrentCall(generation)) handleSpeechStart();
      },
      onFrame: (info) => {
        if (isCurrentCall(generation)) handleVadFrame(info);
      },
      onUtterance: (pcm) => {
        // Only a "listening" call takes a new utterance; echo of Nova's own voice is dropped.
        if (!isCurrentCall(generation) || phase !== 'listening') return;
        audioLevel = 0;
        void processUtterance(pcm, SAMPLE_RATE, generation);
      },
      // Noise, not speech: whatever was cancelled to wait for the user's "continuation" is sent now.
      onMisfire: () => resumeCarry(generation),
      onFailure: (error) => {
        console.warn('Silero VAD failed, falling back to RMS detector', error);
        silero = null;
        tts.setVolume(1);
        bargePolicy.reset();
        detector?.reset();
        resumeCarry(generation);
      },
    });
  }

  function handleSamples(samples: Float32Array, sampleRate: number, generation: number) {
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    audioLevel = Math.min(1, Math.sqrt(energy / samples.length) * 10);

    if (silero) {
      if (shouldFeedVad(phase, callSettings.bargeIn)) silero.push(samples);
      return;
    }
    if (phase !== 'listening' || !detector) return;
    const utterance = detector.push(samples);
    if (utterance) {
      detector.reset();
      audioLevel = 0;
      void processUtterance(utterance, sampleRate, generation);
    }
  }

  /** A cancelled request must never be lost: if no real continuation arrived, send it as it was. */
  function resumeCarry(generation: number) {
    if (!isCurrentCall(generation) || phase !== 'listening') return;
    if (carryAudio) {
      const audio = carryAudio;
      carryAudio = null;
      void processUtterance(audio, SAMPLE_RATE, generation);
    } else if (carryText) {
      // Text only: no audio to transcribe, processUtterance sends carryText as the message.
      void processUtterance(new Float32Array(0), SAMPLE_RATE, generation);
    }
  }

  /** The user started talking (Silero only). Merge with an utterance that is still being processed. */
  function handleSpeechStart() {
    const action = actionOnSpeechStart(phase);
    if (action === 'merge-audio' && inflightPcm) {
      // Still turning speech into text: stop that request and send both utterances as one audio.
      carryAudio = inflightPcm;
      turns.cancel();
      phase = 'listening';
    } else if (action === 'merge-text' && turnTranscript) {
      // Gemini has not started answering: drop the request and send both texts as one message.
      carryText = turnTranscript;
      turns.cancel();
      messages = messages.slice(0, turnAssistantIndex - 1);
      phase = 'listening';
    }
  }

  function handleVadFrame(info: VadFrameInfo) {
    const action = bargePolicy.step(info, callSettings.bargeIn && phase === 'speaking');
    if (action === 'duck') tts.setVolume(DUCK_VOLUME);
    else if (action === 'unduck') tts.setVolume(1, 120);
    else if (action === 'interrupt') interruptSpeaking();
  }

  /** Confirmed barge-in: stop Nova and remember only what the user actually heard. */
  function interruptSpeaking() {
    turns.cancel();
    tts.stop();
    const heard = heardText(startedSentences);
    startedSentences = [];
    if (heard) {
      history = [
        ...history,
        { role: 'user', text: turnTranscript },
        { role: 'assistant', text: heard },
      ];
      messages = messages.map((message, index) =>
        index === turnAssistantIndex ? { role: 'assistant', text: heard } : message,
      );
    } else {
      carryText = turnTranscript;
      messages = messages.slice(0, turnAssistantIndex - 1);
    }
    errorMessage = '';
    phase = 'listening';
  }

  function isCurrentCall(generation: number): boolean {
    return generation === callGeneration && uiState.isVoiceCallOpen;
  }

  async function processUtterance(samples: Float32Array, sampleRate: number, generation: number) {
    const turn = turns.begin();
    const isLive = () => isCurrentCall(generation) && turn.isCurrent();
    mark('utterance_end');
    // A previous utterance whose speech-to-text was cancelled is sent together with this one.
    const merged = carryAudio ? concatPcm(carryAudio, samples, sampleRate) : null;
    carryAudio = null;
    const pcm = trimTrailingSilence(merged ?? samples, sampleRate);
    inflightPcm = pcm;
    startedSentences = [];
    phase = 'transcribing';

    let transcript = '';
    let answer = '';
    let assistantIndex = -1;
    let note = '';

    /** Show the user's message and an empty reply; from here on the turn counts as "thinking". */
    const startTurnUi = (text: string) => {
      transcript = text;
      messages = [...messages, { role: 'user', text }, { role: 'assistant', text: '' }];
      assistantIndex = messages.length - 1;
      turnTranscript = text;
      turnAssistantIndex = assistantIndex;
    };
    const handleChunk = (chunk: string) => {
      if (!isLive()) return;
      answer += chunk;
      messages = messages.map((message, index) =>
        index === assistantIndex ? { role: 'assistant', text: answer } : message,
      );
      if (chunk.trim()) {
        if (phase !== 'speaking') {
          mark('first_chunk');
          since('stt_done', 'first_chunk');
        }
        phase = 'speaking';
        tts.push(chunk);
      }
    };

    try {
      let done = false;
      const useDirect =
        voiceSettings.sttMode === 'cloud' &&
        !carryText &&
        pcm.length > 0 &&
        directAudio.available(pcm.length / sampleRate);

      if (useDirect) {
        try {
          await directAudio.ask({
            pcm,
            rate: sampleRate,
            history,
            systemPrompt: PHONE_SYSTEM_PROMPT,
            signal: turn.signal,
            onTranscript: (text) => {
              if (!isLive()) return;
              mark('stt_done');
              since('utterance_end', 'stt_done');
              startTurnUi(text || '…');
              phase = 'thinking';
              errorMessage = '';
            },
            onAnswer: (chunk) => {
              if (!isLive()) return;
              // The model skipped the transcript line: still show and keep the turn.
              if (assistantIndex < 0) {
                mark('stt_done');
                startTurnUi('(အသံ)');
              }
              handleChunk(chunk);
            },
          });
          done = true;
        } catch (error) {
          // Only a failure before any answer text arrived can fall back without repeating speech.
          if (!isLive() || !(error instanceof DirectAudioError) || error.answerStarted) throw error;
          count('direct_audio_fallback');
          if (assistantIndex >= 0) messages = messages.slice(0, assistantIndex - 1);
          assistantIndex = -1;
          transcript = '';
          answer = '';
          turnTranscript = '';
          note = `Cloud တိုက်ရိုက်အသံ မရလို့ Local STT သုံးထားပါသည်: ${error.message}`;
          phase = 'transcribing';
        }
      }

      if (!done) {
        const stt = pcm.length
          ? await (note || useDirect ? speechToTextFallback : speechToText)(
              pcm,
              sampleRate,
              turn.signal,
            )
          : { text: '', note: '' };
        mark('stt_done');
        since('utterance_end', 'stt_done');
        if (!isLive()) return;
        let text = stt.text.trim();
        if (carryText) {
          // A previous message whose Gemini request was cancelled is sent together with this one.
          text = mergeTranscripts(carryText, text);
          carryText = '';
        }
        if (!text) {
          phase = 'listening';
          return;
        }
        startTurnUi(text);
        phase = 'thinking';
        errorMessage = note || stt.note;

        await chatService.sendMessageStream(text, handleChunk, history, {
          systemPrompt: PHONE_SYSTEM_PROMPT,
          signal: turn.signal,
        });
      }
      if (!isLive()) return;

      await tts.flush();
      if (!isLive()) return;

      if (answer.trim()) {
        history = [
          ...history,
          { role: 'user', text: transcript },
          { role: 'assistant', text: answer },
        ];
      } else {
        if (assistantIndex >= 0) messages = messages.slice(0, -1);
        errorMessage = 'Gemini က အသံပြန်ဖတ်ရန် အဖြေမပေးခဲ့ပါ။';
      }
      if (callSettings.bargeIn && silero?.isSpeaking) {
        tts.setVolume(1, 120);
        bargePolicy.reset();
        detector?.reset();
      } else {
        resetDetectors();
      }
      phase = 'listening';
    } catch (error) {
      // A superseded / cancelled turn must stay silent: no error banner, no state change.
      if (!isLive()) return;
      tts.stop();
      resetDetectors();
      errorMessage = errorText(error);
      phase = 'listening';
    }
  }

  function resetDetectors() {
    detector?.reset();
    silero?.reset();
    bargePolicy.reset();
  }

  function releaseAudio() {
    if (workletNode) {
      workletNode.port.onmessage = null;
      workletNode.disconnect();
      workletNode = null;
    }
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
    silero = null;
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
    turns.cancel();
    tts.stop();
    if (previousTtsErrorHandler) {
      tts.onError = previousTtsErrorHandler;
      previousTtsErrorHandler = null;
    }
    if (sentenceHooked) {
      tts.onSentence = previousOnSentence;
      previousOnSentence = null;
      sentenceHooked = false;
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

  function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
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
