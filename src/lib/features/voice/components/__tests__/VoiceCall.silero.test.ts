import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/svelte';

const h = vi.hoisted(() => {
  const ttsMock = {
    onError: (() => {}) as (e: unknown) => void,
    onSentence: null as null | ((e: { type: string; index: number; text: string }) => void),
    push: vi.fn(),
    flush: vi.fn(),
    stop: vi.fn(),
    stopSession: vi.fn(),
    setVolume: vi.fn(),
    setGain: vi.fn(),
    currentGain: 1.15,
    sessionId: 1,
    currentOutputDb: -120,
    isSpeaking: true,
    isQueueIdle: true,
    isSynthesizing: false,
  };
  return {
    ttsMock,
    directAudio: vi.fn(),
    liveWarmup: vi.fn(),
    liveTranscribe: vi.fn(),
    liveBeginStream: vi.fn(),
    speechToText: vi.fn(),
    transcribeCloudOnly: vi.fn(),
    transcribeLocal: vi.fn(),
    routerTranscribe: vi.fn(),
    routerBeginStream: vi.fn(),
    sendMessageStream: vi.fn(),
    vadReset: vi.fn(),
    vadProcess: vi.fn(),
    vadAvailable: vi.fn(),
    speakerClassify: vi.fn(),
  };
});

vi.mock('../../services/ttsService', () => ({ tts: h.ttsMock }));
vi.mock('../../services/speechToText', () => ({
  speechToText: h.speechToText,
  resetCloudStt: vi.fn(),
}));
vi.mock('../../services/directAudio', () => ({
  directAudio: { answer: h.directAudio },
  resetDirectAudio: vi.fn(),
}));
vi.mock('../../services/liveStt', () => ({
  liveStt: {
    transcribe: h.liveTranscribe,
    beginStream: h.liveBeginStream,
  },
  resetLiveStt: vi.fn(),
  warmupLiveStt: h.liveWarmup,
}));
vi.mock('../../services/sttRouter', () => ({
  sttRouter: {
    transcribeSegment: h.routerTranscribe,
    beginStreamingSession: h.routerBeginStream,
    finishStreamingSession: async (
      stream: { finish: (signal?: AbortSignal) => Promise<{ text: string; finalMs: number }> },
      pcm: Float32Array,
      rate: number,
      signal?: AbortSignal,
    ) => {
      try {
        const result = await stream.finish(signal);
        if (result.text.trim()) {
          return {
            text: result.text.trim(),
            provider: 'live',
            latencyMs: result.finalMs,
            fallbackFrom: [],
          };
        }
      } catch {
        // The mock router exercises the same cloud/local fallback path as production.
      }
      return h.routerTranscribe(pcm, rate, signal, ['live']);
    },
    reset: vi.fn(),
  },
}));
vi.mock('$lib/features/chat/services/chatService', () => ({
  chatService: { sendMessageStream: h.sendMessageStream },
}));
vi.mock('../../services/vadService', () => ({
  vadAvailable: h.vadAvailable,
  vadProcess: h.vadProcess,
  vadReset: h.vadReset,
}));
vi.mock('../../services/speakerIdService', () => ({
  speakerIdService: {
    classify: h.speakerClassify,
    resetCall: vi.fn().mockResolvedValue(undefined),
    unload: vi.fn().mockResolvedValue(undefined),
  },
}));

import VoiceCall from '../VoiceCall.svelte';
import { uiState } from '$lib/stores/uiStore.svelte';
import { callSettings } from '$lib/features/settings/stores/callSettingsStore.svelte';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';
import { setDevRecorderEnabled } from '../../stores/devRecorderSettings.svelte';
import { DevRecorder } from '../../services/devRecorder';
import { captureFloorLive } from '../../stores/captureFloorLive.svelte';

const FRAME = 512;
let workletPort: { onmessage: ((e: { data: Float32Array }) => void) | null };
let addModule: Mock<(...args: unknown[]) => Promise<void>>;

class FakeNode {
  connect = vi.fn();
  disconnect = vi.fn();
  gain = { value: 1 };
}
class FakeWorkletNode extends FakeNode {
  port = { onmessage: null as ((e: { data: Float32Array }) => void) | null };
  constructor() {
    super();
    workletPort = this.port;
  }
}
class FakeAudioContext {
  sampleRate = 16000;
  state = 'running';
  destination = {};
  audioWorklet = { addModule: (...a: unknown[]) => addModule(...a) };
  resume = async () => {};
  close = async () => {};
  createMediaStreamSource = () => new FakeNode();
  createGain = () => new FakeNode();
  createScriptProcessor = () => {
    throw new Error('ScriptProcessor should not be used when the worklet works');
  };
}

/** One 512-sample frame whose "probability" is encoded in its first sample (see vadProcess mock). */
function chunk(probs: number[]) {
  const out = new Float32Array(probs.length * FRAME);
  probs.forEach((p, i) => (out[i * FRAME] = p));
  return out;
}
const speech = (n: number) => Array(n).fill(0.9);
const quiet = (n: number) => Array(n).fill(0.02);
/** Delivers audio the way the worklet does: one 512-sample message per 32 ms, paced so inference keeps up. */
const feed = async (probs: number[]) => {
  for (const p of probs) {
    workletPort.onmessage?.({ data: chunk([p]) });
    await new Promise((r) => setTimeout(r, 0));
  }
};
const feedFull = async (probs: number[]) => {
  for (const p of probs) {
    const frame = new Float32Array(FRAME);
    frame.fill(p);
    workletPort.onmessage?.({ data: frame });
    await new Promise((r) => setTimeout(r, 0));
  }
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

async function startCall() {
  render(VoiceCall);
  uiState.isVoiceCallOpen = true;
  await settle();
  expect(workletPort).toBeTruthy();
}

async function openCaptions() {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (item) => item.getAttribute('aria-label') === 'စာတန်း',
  );
  button?.click();
  await settle();
}

async function openTranscript() {
  await openCaptions();
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (item) => item.textContent?.trim() === 'မှတ်တမ်းအပြည့်',
  );
  button?.click();
  await settle();
}

describe('VoiceCall with Silero VAD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    voiceSettings.setAllowCloudStt(true);
    voiceSettings.setSttMode('cloud');
    callSettings.setBargeInMode('classic');
    callSettings.setBargeIn(false);
    callSettings.setVadMode('auto');
    voiceSettings.setSpeakerIdEnabled(false);
    callSettings.setSmartBargeInDryRun(false);
    callSettings.setEarMode('off');
    addModule = vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined);
    h.vadAvailable.mockReturnValue(true);
    h.liveWarmup.mockResolvedValue(20);
    h.liveTranscribe.mockResolvedValue({
      text: 'live transcript',
      model: 'test-model',
      connectMs: 20,
      finalMs: 45,
    });
    h.liveBeginStream.mockImplementation(() => ({
      push: vi.fn(),
      finish: vi.fn().mockResolvedValue({
        text: 'live transcript',
        connectMs: 20,
        finalMs: 15,
      }),
      abort: vi.fn(),
    }));
    h.transcribeCloudOnly.mockImplementation(
      async (pcm: Float32Array, rate: number, signal?: AbortSignal) => {
        const result = await h.speechToText(pcm, rate, signal);
        return { text: result.text, provider: 'cloud' };
      },
    );
    h.transcribeLocal.mockResolvedValue('local transcript');
    h.routerBeginStream.mockImplementation((options?: { onInterim?: (text: string) => void }) => {
      const stored = JSON.parse(localStorage.getItem('nova-voice-settings') ?? '{}') as {
        sttMode?: string;
        allowCloudStt?: boolean;
      };
      return stored.sttMode === 'live' && stored.allowCloudStt !== false
        ? h.liveBeginStream(options)
        : null;
    });
    h.routerTranscribe.mockImplementation(
      async (pcm: Float32Array, rate: number, signal?: AbortSignal, exclude: string[] = []) => {
        const stored = JSON.parse(localStorage.getItem('nova-voice-settings') ?? '{}') as {
          sttMode?: string;
          allowCloudStt?: boolean;
        };
        if (stored.allowCloudStt === false) {
          return {
            text: await h.transcribeLocal(pcm, rate, signal),
            provider: 'local',
            latencyMs: 1,
          };
        }
        if (stored.sttMode === 'live' && !exclude.includes('live')) {
          try {
            const result = await h.liveTranscribe(pcm, rate, signal);
            return { ...result, provider: 'live', latencyMs: result.finalMs };
          } catch {
            return h.routerTranscribe(pcm, rate, signal, ['live']);
          }
        }
        if (stored.sttMode === 'local' && !exclude.includes('local')) {
          return {
            text: await h.transcribeLocal(pcm, rate, signal),
            provider: 'local',
            latencyMs: 1,
          };
        }
        const result = await h.transcribeCloudOnly(pcm, rate, signal);
        if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        return {
          ...result,
          latencyMs: 1,
          ...(exclude.includes('live') ? { fallbackFrom: ['live'] } : {}),
        };
      },
    );
    h.vadReset.mockResolvedValue(undefined);
    h.vadProcess.mockImplementation(async (frames: Float32Array) =>
      Array.from({ length: frames.length / FRAME }, (_, i) => frames[i * FRAME]),
    );
    h.speakerClassify.mockResolvedValue({
      label: 'Unknown',
      id: null,
      sim: null,
      ownerSimilarity: null,
      bestOtherSimilarity: null,
      unknownReason: 'grey_zone',
      pitchBand: null,
      f0Hz: null,
      latencyMs: 1,
    });
    h.directAudio.mockImplementation(
      async (
        pcm: Float32Array,
        rate: number,
        options: {
          history?: unknown[];
          systemPrompt?: string;
          signal?: AbortSignal;
          callbacks?: {
            onTranscript?: (text: string) => string | void;
            onAnswer?: (text: string) => void;
          };
        },
      ) => {
        if (!pcm.length) {
          const transformed = options.callbacks?.onTranscript?.('');
          const transcript = typeof transformed === 'string' ? transformed : '';
          if (!transcript) return { transcript: '', answer: '', source: 'local', note: '' };
          let answer = '';
          await h.sendMessageStream(
            transcript,
            (chunk: string) => {
              answer += chunk;
              options.callbacks?.onAnswer?.(chunk);
            },
            options.history,
            { systemPrompt: options.systemPrompt, signal: options.signal },
          );
          return { transcript, answer, source: 'local', note: '' };
        }
        const { text, note } = await h.speechToText(pcm, rate, options.signal);
        const originalTranscript = text.trim();
        if (!originalTranscript) {
          return { transcript: '', answer: '', source: 'local', note };
        }
        const transformed = options.callbacks?.onTranscript?.(originalTranscript);
        const transcript = typeof transformed === 'string' ? transformed : originalTranscript;
        let answer = '';
        await h.sendMessageStream(
          transcript,
          (chunk: string) => {
            answer += chunk;
            options.callbacks?.onAnswer?.(chunk);
          },
          options.history,
          { systemPrompt: options.systemPrompt, signal: options.signal },
        );
        return { transcript, answer, source: 'local', note };
      },
    );
    h.speechToText.mockResolvedValue({ text: 'hello', note: '' });
    h.sendMessageStream.mockImplementation(async (_t: string, onChunk: (c: string) => void) => {
      onChunk('Hi there. ');
    });
    h.ttsMock.flush.mockImplementation(async () => {
      h.ttsMock.isSpeaking = false;
      h.ttsMock.isQueueIdle = true;
      h.ttsMock.isSynthesizing = false;
    });
    h.ttsMock.onSentence = null;
    h.ttsMock.isSpeaking = true;
    h.ttsMock.isQueueIdle = false;
    h.ttsMock.isSynthesizing = false;
    h.ttsMock.currentGain = 1.15;
    h.ttsMock.sessionId = 1;
    h.ttsMock.currentOutputDb = -120;
    h.ttsMock.stop.mockImplementation(() => {
      h.ttsMock.sessionId += 1;
    });
    h.ttsMock.stopSession.mockImplementation((sessionId: number) => {
      if (sessionId !== h.ttsMock.sessionId) return false;
      h.ttsMock.stop();
      return true;
    });
    (globalThis as Record<string, unknown>).AudioContext = FakeAudioContext;
    (globalThis as Record<string, unknown>).AudioWorkletNode = FakeWorkletNode;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }),
      },
    });
  });

  afterEach(() => {
    uiState.isVoiceCallOpen = false;
    setDevRecorderEnabled(false);
    cleanup();
  });

  it('shows and hides the REC badge reactively with the shared recorder setting', async () => {
    setDevRecorderEnabled(false);
    await startCall();
    expect(document.querySelector('.dev-rec-badge')).toBeNull();

    setDevRecorderEnabled(true);
    await waitFor(() => expect(document.querySelector('.dev-rec-badge')).not.toBeNull());

    setDevRecorderEnabled(false);
    await waitFor(() => expect(document.querySelector('.dev-rec-badge')).toBeNull());
  });

  it('does not classify speaker ID while the dev recorder is off', async () => {
    setDevRecorderEnabled(false);
    voiceSettings.setSpeakerIdEnabled(true);
    await startCall();

    await feed([...quiet(4), ...speech(12), ...quiet(30)]);
    await settle();

    expect(h.speakerClassify).not.toHaveBeenCalled();
  });

  it('does not let a slow speaker classification delay the answer or listening phase', async () => {
    setDevRecorderEnabled(true);
    vi.spyOn(DevRecorder.prototype, 'beginCall').mockReturnValue(true);
    voiceSettings.setSpeakerIdEnabled(true);
    h.speakerClassify.mockImplementation(() => new Promise(() => {}));
    await startCall();

    await feed([...quiet(4), ...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledOnce();
    expect(h.ttsMock.push).toHaveBeenCalledWith('Hi there. ');
    await waitFor(() =>
      expect(document.querySelector('.call-visualizer.listening')).not.toBeNull(),
    );
  });

  it('shows a friendly TTS notice without exposing the raw error in the call UI', async () => {
    await startCall();
    h.ttsMock.onError(new Error('speaker backend detail'));
    await settle();

    expect(document.body.textContent).toContain('အသံပြန်ဖတ်ရာမှာ ပြဿနာဖြစ်နေပါတယ်။');
    expect(document.body.textContent).not.toContain('speaker backend detail');
  });

  it('ends a recorder enabled while the call is already running', async () => {
    vi.spyOn(DevRecorder.prototype, 'beginCall').mockReturnValue(true);
    const endCall = vi.spyOn(DevRecorder.prototype, 'endCall').mockResolvedValue(null);
    setDevRecorderEnabled(false);
    await startCall();

    setDevRecorderEnabled(true);
    await feed(quiet(2));
    uiState.isVoiceCallOpen = false;
    await settle();

    expect(endCall).toHaveBeenCalledOnce();
  });

  it('does not carry TTS overlap from idle frames into the next utterance', async () => {
    setDevRecorderEnabled(true);
    const saveUtterance = vi.spyOn(DevRecorder.prototype, 'saveUtterance').mockResolvedValue(null);
    await startCall();

    h.ttsMock.isSpeaking = true;
    await feed(quiet(4));
    h.ttsMock.isSpeaking = false;
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(saveUtterance).toHaveBeenCalled();
    expect(saveUtterance.mock.calls.at(-1)?.[1].ttsOverlap).toBe(false);
  });

  it('marks speakerReliable false during Nova speech while keeping label and similarity', async () => {
    setDevRecorderEnabled(true);
    voiceSettings.setSpeakerIdEnabled(true);
    callSettings.setBargeIn(true);
    vi.spyOn(DevRecorder.prototype, 'beginCall').mockReturnValue(true);
    const saveUtterance = vi.spyOn(DevRecorder.prototype, 'saveUtterance').mockResolvedValue(null);
    h.speakerClassify.mockResolvedValue({
      label: 'Owner',
      id: 'owner-parker',
      sim: 0.72,
      ownerSimilarity: 0.72,
      bestOtherSimilarity: 0.21,
      unknownReason: null,
      pitchBand: 'Mid',
      f0Hz: 150,
      latencyMs: 12,
    });
    await startCall();

    // First utterance while Nova is speaking -> speakerReliable: false, label & similarity kept.
    h.ttsMock.isSpeaking = true;
    await feedFull([...speech(12), ...quiet(30)]);
    await settle();

    expect(saveUtterance).toHaveBeenCalled();
    const firstMeta = saveUtterance.mock.calls.at(-1)?.[1];
    expect(firstMeta?.ttsOverlap).toBe(true);
    expect(firstMeta?.speakerLabel).toBe('Owner');
    expect(firstMeta?.ownerSimilarity).toBe(0.72);
    expect(firstMeta?.speakerReliable).toBe(false);

    // Second utterance while Nova is quiet -> speakerReliable: true.
    h.ttsMock.isSpeaking = false;
    await feedFull([...speech(12), ...quiet(30)]);
    await settle();

    const secondMeta = saveUtterance.mock.calls.at(-1)?.[1];
    expect(secondMeta?.ttsOverlap).toBe(false);
    expect(secondMeta?.speakerLabel).toBe('Owner');
    expect(secondMeta?.speakerReliable).toBe(true);
  });

  it('closes recorder and call state when the microphone track ends', async () => {
    setDevRecorderEnabled(true);
    vi.spyOn(DevRecorder.prototype, 'beginCall').mockReturnValue(true);
    const endCall = vi.spyOn(DevRecorder.prototype, 'endCall').mockResolvedValue(null);
    let onEnded: (() => void) | undefined;
    const track = {
      stop: vi.fn(),
      addEventListener: vi.fn((_event: string, handler: () => void) => {
        onEnded = handler;
      }),
      removeEventListener: vi.fn(),
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [track],
          getAudioTracks: () => [track],
        }),
      },
    });

    await startCall();
    expect(captureFloorLive.inCall).toBe(true);
    onEnded?.();
    await settle();

    expect(endCall).toHaveBeenCalledOnce();
    expect(captureFloorLive.inCall).toBe(false);
  });

  it('lost worklet end leaves speaking within the bound', async () => {
    h.ttsMock.flush.mockImplementation(() => new Promise<void>(() => {}));
    h.ttsMock.isSpeaking = false;
    h.ttsMock.isQueueIdle = true;
    h.ttsMock.isSynthesizing = false;
    await startCall();
    await feed([...quiet(4), ...speech(12), ...quiet(30)]);
    await settle();
    await waitFor(() => expect(h.ttsMock.flush).toHaveBeenCalledOnce());
    expect(h.ttsMock.onSentence).toBeTypeOf('function');
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Hi there. ' });
    await settle();
    expect(document.querySelector('.call-visualizer.speaking')).not.toBeNull();
    await waitFor(
      () => expect(document.querySelector('.call-visualizer.listening')).not.toBeNull(),
      {
        timeout: 4_500,
      },
    );
  }, 6_000);

  it('keeps speaking at 6.5 seconds while audio plays for 9 seconds', async () => {
    let resolveFlush: () => void = () => {};
    h.ttsMock.flush.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveFlush = resolve;
        }),
    );
    h.ttsMock.isSpeaking = true;
    h.ttsMock.isQueueIdle = false;
    h.ttsMock.isSynthesizing = false;
    await startCall();
    await feed([...quiet(4), ...speech(12), ...quiet(30)]);
    await waitFor(() => expect(h.ttsMock.flush).toHaveBeenCalledOnce());
    expect(h.ttsMock.onSentence).toBeTypeOf('function');
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Hi there. ' });
    await settle();
    expect(document.querySelector('.call-visualizer.speaking')).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 6_500));
    expect(document.querySelector('.call-visualizer.speaking')).not.toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 2_500));
    resolveFlush();
    await settle();
    expect(document.querySelector('.call-visualizer.speaking')).not.toBeNull();

    h.ttsMock.isSpeaking = false;
    h.ttsMock.isQueueIdle = true;
    await waitFor(
      () => expect(document.querySelector('.call-visualizer.listening')).not.toBeNull(),
      {
        timeout: 4_500,
      },
    );
  }, 16_000);

  it('loads the worklet and turns detected speech into a Gemini request with the phone prompt', async () => {
    await startCall();
    expect(addModule).toHaveBeenCalledWith('/worklets/capture.js');
    await feed([...quiet(4), ...speech(12), ...quiet(30)]);
    await settle();
    expect(h.speechToText).toHaveBeenCalledTimes(1);
    const [, , signal] = h.speechToText.mock.calls[0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
    const [text, , history, options] = h.sendMessageStream.mock.calls[0];
    expect(text).toBe('hello');
    expect(history).toEqual([]);
    expect(options.systemPrompt).toMatch(/phone call/i);
    expect(options.systemPrompt).toContain(
      'keep English words, names, and technical terms in standard English spelling',
    );
    expect(options.systemPrompt).toContain(
      'give a complete answer without artificially shortening it',
    );
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(h.ttsMock.push).toHaveBeenCalledWith('Hi there. ');
  });

  it('opens the Live socket at call start in Live mode and not in cloud mode', async () => {
    await startCall();
    expect(h.liveWarmup).not.toHaveBeenCalled();
    cleanup();
    uiState.isVoiceCallOpen = false;
    await settle();

    voiceSettings.setSttMode('live');
    await startCall();
    expect(h.liveWarmup).toHaveBeenCalledTimes(1);
  });

  it('uses Live transcription first and keeps the existing Gemini reply flow', async () => {
    voiceSettings.setSttMode('live');
    await startCall();
    expect(h.liveWarmup).toHaveBeenCalledTimes(1);
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.liveBeginStream).toHaveBeenCalledTimes(1);
    const stream = h.liveBeginStream.mock.results[0].value;
    expect(stream.push).toHaveBeenCalled();
    expect(stream.finish).toHaveBeenCalledTimes(1);
    expect(h.speechToText).not.toHaveBeenCalled();
    expect(h.sendMessageStream.mock.calls[0][0]).toBe('live transcript');
  });

  it('does not classify Live STT when Ear Mode is off', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('off');
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
    expect(h.sendMessageStream.mock.calls[0][3].systemPrompt).toMatch(/phone call/i);
  });

  it('shows a distinct status while the idle classifier is deciding', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    let classifierSignal: AbortSignal | undefined;
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        _onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string; signal?: AbortSignal },
      ) => {
        if (options.systemPrompt?.includes('idle-listening classifier')) {
          classifierSignal = options.signal;
          await new Promise<void>((resolve) => {
            options.signal?.addEventListener('abort', () => resolve(), { once: true });
          });
        }
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(document.body.textContent).toContain('စကားကို စစ်ဆေးနေသည်');
    expect(document.body.textContent).not.toContain('စကားသံကို စာသားပြောင်းနေသည်');
    expect(classifierSignal?.aborted).toBe(false);
    uiState.isVoiceCallOpen = false;
    await settle();
    expect(classifierSignal?.aborted).toBe(true);
  });

  it('does not let Shadow mode delay or change the Live STT reply', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('shadow');
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string },
      ) => {
        if (options.systemPrompt?.includes('idle-listening classifier')) {
          onChunk(
            '{"decision":"STORE","confidence":0.95,"reason":"Useful context","transcript":"live transcript"}',
          );
        } else {
          onChunk('Answer.');
        }
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(2);
    expect(h.sendMessageStream.mock.calls[1][3].systemPrompt).toMatch(/phone call/i);
    expect(h.sendMessageStream.mock.calls[1][3].systemPrompt).not.toContain(
      'Nearby speech (not addressed to Nova): live transcript',
    );
    expect(h.ttsMock.push).toHaveBeenCalledWith('Answer.');
  });

  it('stores a confident STORE in RAM and routes it into the next Live STT prompt', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    let transcriptIndex = 0;
    h.liveBeginStream.mockImplementation(() => {
      transcriptIndex += 1;
      return {
        push: vi.fn(),
        finish: vi.fn().mockResolvedValue({
          text: transcriptIndex === 1 ? 'side conversation' : 'hello Nova',
          connectMs: 20,
          finalMs: 15,
        }),
        abort: vi.fn(),
      };
    });
    let classifications = 0;
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string },
      ) => {
        if (options.systemPrompt?.includes('idle-listening classifier')) {
          classifications += 1;
          onChunk(
            classifications === 1
              ? '{"decision":"STORE","confidence":0.95,"reason":"Useful commitment","transcript":"side conversation"}'
              : '{"decision":"ANSWER","confidence":0.9,"reason":"Addressed to Nova","transcript":"hello Nova"}',
          );
        } else {
          onChunk('Hello.');
        }
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.message.user')).toBeNull();

    await feed([...speech(12), ...quiet(30)]);
    await settle();
    expect(h.sendMessageStream).toHaveBeenCalledTimes(3);
    const replyCall = h.sendMessageStream.mock.calls[2];
    expect(replyCall[3].systemPrompt).toContain('- side conversation');
    expect(replyCall[0]).toBe('hello Nova');
  });

  it('opens a new stream when the microphone device changes mid-call', async () => {
    const makeStream = (deviceId: string) => {
      const track = {
        stop: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        applyConstraints: vi.fn().mockResolvedValue(undefined),
        getSettings: () => ({ deviceId, autoGainControl: true }),
      };
      return { track, stream: { getTracks: () => [track], getAudioTracks: () => [track] } };
    };
    const first = makeStream('mic-old');
    const second = makeStream('mic-new');
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(first.stream)
      .mockResolvedValueOnce(second.stream);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    voiceSettings.setMicrophoneDevice('mic-old');
    await startCall();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const muteButton = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.getAttribute('aria-label') === 'အသံပိတ်',
    );
    muteButton?.click();
    await settle();

    voiceSettings.setMicrophoneDevice('mic-new');
    await settle();

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[1][0].audio.deviceId).toEqual({ exact: 'mic-new' });
    expect(first.track.stop).toHaveBeenCalled();
    expect(second.track.stop).not.toHaveBeenCalled();
    expect(
      Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.getAttribute('aria-label') === 'အသံပြန်ဖွင့်',
      ),
    ).toBeTruthy();
    voiceSettings.setMicrophoneDevice('');
  });

  it('mute discards mic audio and does not push it to the live STT stream', async () => {
    voiceSettings.setSttMode('live');
    const pushes: Mock[] = [];
    h.liveBeginStream.mockImplementation(() => {
      const push = vi.fn();
      pushes.push(push);
      return {
        push,
        finish: vi.fn().mockResolvedValue({ text: '', connectMs: 20, finalMs: 15 }),
        abort: vi.fn(),
      };
    });
    await startCall();
    const muteButton = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.getAttribute('aria-label') === 'အသံပိတ်',
    );
    muteButton?.click();
    await settle();
    expect(pushes).toHaveLength(1);
    const keepalivePushCount = pushes[0].mock.calls.length;
    await feed(speech(12));
    await settle();
    expect(pushes[0]).toHaveBeenCalledTimes(keepalivePushCount);
  });

  it('drops non-speech STT markers such as <snort> instead of answering them', async () => {
    voiceSettings.setSttMode('live');
    h.liveBeginStream.mockReturnValue({
      push: vi.fn(),
      finish: vi.fn().mockResolvedValue({ text: '<snort>', connectMs: 20, finalMs: 15 }),
      abort: vi.fn(),
    });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(document.querySelector('.message.user')).toBeNull();
    expect(h.ttsMock.push).not.toHaveBeenCalled();
  });

  it('never speaks or shows a read-back "[overheard…]" tag from the model', async () => {
    voiceSettings.setSttMode('live');
    let modelTurn = 0;
    h.liveBeginStream.mockReturnValue({
      push: vi.fn(),
      finish: vi.fn().mockResolvedValue({ text: 'hello Nova', connectMs: 20, finalMs: 15 }),
      abort: vi.fn(),
    });
    h.sendMessageStream.mockImplementation(
      async (_text: string, onChunk: (chunk: string) => void) => {
        modelTurn += 1;
        if (modelTurn === 1) {
          onChunk('[overheard, not ');
          onChunk('addressed to you] Hello there.');
        } else {
          onChunk('Got it.');
        }
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    const spoken = h.ttsMock.push.mock.calls.map((call: unknown[]) => String(call[0])).join('');
    expect(spoken).toBe('Hello there.');
    expect(document.body.textContent).not.toContain('[overheard');

    h.liveBeginStream.mockReturnValue({
      push: vi.fn(),
      finish: vi.fn().mockResolvedValue({ text: 'follow up', connectMs: 20, finalMs: 15 }),
      abort: vi.fn(),
    });
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    expect(h.sendMessageStream.mock.calls.at(-1)?.[2]).toEqual([
      { role: 'user', text: 'hello Nova' },
      { role: 'assistant', text: 'Hello there.' },
    ]);
  });

  it('discards a confident idle IGNORE without answering or storing it', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    h.liveBeginStream.mockReturnValue({
      push: vi.fn(),
      finish: vi.fn().mockResolvedValue({
        text: 'background television',
        connectMs: 20,
        finalMs: 15,
      }),
      abort: vi.fn(),
    });
    h.sendMessageStream.mockImplementation(
      async (_text: string, onChunk: (chunk: string) => void) => {
        onChunk(
          '{"decision":"IGNORE","confidence":0.95,"reason":"Television","transcript":"background television"}',
        );
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
    expect(h.ttsMock.push).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('overheard memory (1)');
  });

  it('fails open for malformed Ear classifier output', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string },
      ) => {
        onChunk(
          options.systemPrompt?.includes('idle-listening classifier') ? 'not json' : 'Answer.',
        );
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(2);
    expect(h.sendMessageStream.mock.calls[1][3].systemPrompt).toMatch(/phone call/i);
    expect(h.ttsMock.push).toHaveBeenCalledWith('Answer.');
  });

  it('fails open for a low-confidence IGNORE', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string },
      ) => {
        onChunk(
          options.systemPrompt?.includes('idle-listening classifier')
            ? '{"decision":"IGNORE","confidence":0.4,"reason":"Uncertain","transcript":"live transcript"}'
            : 'Answer.',
        );
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(2);
    expect(h.ttsMock.push).toHaveBeenCalledWith('Answer.');
  });

  it('fails open for a low-confidence STORE instead of retaining the speech silently', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string },
      ) => {
        onChunk(
          options.systemPrompt?.includes('idle-listening classifier')
            ? '{"decision":"STORE","confidence":0.4,"reason":"Uncertain","transcript":"live transcript"}'
            : 'Answer.',
        );
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(2);
    expect(h.ttsMock.push).toHaveBeenCalledWith('Answer.');
    expect(document.body.textContent).not.toContain('overheard memory (1)');
  });

  it('fails open when the Ear classifier request errors', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string },
      ) => {
        if (options.systemPrompt?.includes('idle-listening classifier')) {
          throw new Error('classifier unavailable');
        }
        onChunk('Answer.');
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(2);
    expect(h.ttsMock.push).toHaveBeenCalledWith('Answer.');
  });

  it('aborts an in-flight Ear classifier when its voice turn is cancelled', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    let classifierSignal: AbortSignal | undefined;
    h.sendMessageStream.mockImplementation(
      async (
        _text: string,
        _onChunk: (chunk: string) => void,
        _history: unknown,
        options: { systemPrompt?: string; signal?: AbortSignal },
      ) => {
        if (options.systemPrompt?.includes('idle-listening classifier')) {
          classifierSignal = options.signal;
          await new Promise<void>((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
              once: true,
            });
          });
        }
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    expect(classifierSignal).toBeInstanceOf(AbortSignal);
    expect(classifierSignal?.aborted).toBe(false);

    uiState.isVoiceCallOpen = false;
    await settle();
    expect(classifierSignal?.aborted).toBe(true);
  });

  it('routes cloud STT through the idle classifier when Ear mode is on', async () => {
    callSettings.setEarMode('on');
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.sendMessageStream).toHaveBeenCalledTimes(2);
    expect(h.sendMessageStream.mock.calls[0][3].systemPrompt).toMatch(/idle-listening classifier/i);
    expect(h.sendMessageStream.mock.calls[1][3].systemPrompt).toMatch(/phone call/i);
  });

  it('clears stored speech when the call ends', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setEarMode('on');
    h.liveBeginStream.mockReturnValue({
      push: vi.fn(),
      finish: vi.fn().mockResolvedValue({
        text: 'appointment is tomorrow',
        connectMs: 20,
        finalMs: 15,
      }),
      abort: vi.fn(),
    });
    h.sendMessageStream.mockImplementation(
      async (_text: string, onChunk: (chunk: string) => void) => {
        onChunk(
          '{"decision":"STORE","confidence":0.95,"reason":"Appointment","transcript":"appointment is tomorrow"}',
        );
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    await openTranscript();
    expect(document.body.textContent).toContain('overheard memory (1)');

    uiState.isVoiceCallOpen = false;
    await settle();
    expect(document.body.textContent).not.toContain('overheard memory (1)');
  });

  it('aborts the active live stream on misfire without finishing', async () => {
    voiceSettings.setSttMode('live');
    await startCall();
    await feed([...speech(4), ...quiet(30)]);
    await settle();

    expect(h.liveBeginStream).toHaveBeenCalledTimes(1);
    const stream = h.liveBeginStream.mock.results[0].value;
    expect(stream.abort).toHaveBeenCalledTimes(1);
    expect(stream.finish).not.toHaveBeenCalled();
    expect(h.sendMessageStream).not.toHaveBeenCalled();
  });

  it('ends early when interim transcript finishes with punctuation during a pause', async () => {
    voiceSettings.setSttMode('live');
    let emitInterim: ((text: string) => void) | undefined;
    const finish = vi.fn().mockResolvedValue({ text: 'Hello.', connectMs: 10, finalMs: 10 });
    h.liveBeginStream.mockImplementation((opts?: { onInterim?: (text: string) => void }) => {
      emitInterim = opts?.onInterim;
      return { push: vi.fn(), finish, abort: vi.fn() };
    });
    await startCall();
    await feed(speech(10)); // 320 ms speech
    emitInterim?.('Hello.');
    await feed(quiet(10)); // 320 ms quiet (< 450 ms shortSilenceMs, >= 320 ms early threshold)
    await settle();

    expect(finish).toHaveBeenCalledTimes(1);
    expect(h.sendMessageStream.mock.calls[0][0]).toBe('Hello.');
  });

  it('does not cut off early when interim transcript lacks sentence punctuation', async () => {
    voiceSettings.setSttMode('live');
    let emitInterim: ((text: string) => void) | undefined;
    const finish = vi.fn().mockResolvedValue({ text: 'Hello world.', connectMs: 10, finalMs: 10 });
    h.liveBeginStream.mockImplementation((opts?: { onInterim?: (text: string) => void }) => {
      emitInterim = opts?.onInterim;
      return { push: vi.fn(), finish, abort: vi.fn() };
    });
    await startCall();
    await feed(speech(10)); // 320 ms speech
    emitInterim?.('Hello'); // mid-sentence pause without punctuation
    await feed(quiet(10)); // 320 ms quiet (< 450 ms shortSilenceMs)
    await settle();

    expect(finish).not.toHaveBeenCalled();

    await feed(quiet(6)); // crosses shortSilenceMs
    await settle();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(h.sendMessageStream.mock.calls[0][0]).toBe('Hello world.');
  });

  it('falls back to cloud STT when Live transcription fails', async () => {
    voiceSettings.setSttMode('live');
    h.liveBeginStream.mockImplementation(() => ({
      push: vi.fn(),
      finish: vi.fn().mockRejectedValue(new Error('socket failed')),
      abort: vi.fn(),
    }));
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.liveBeginStream).toHaveBeenCalledTimes(1);
    expect(h.speechToText).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(
      [...document.querySelectorAll('.fallback-notice')].map((node) => node.textContent).join(' '),
    ).toContain('Live STT မအောင်မြင်');
    expect(document.querySelector('.call-error')).toBeNull();
  });

  it('uses only local STT during a call when cloud STT is disabled', async () => {
    voiceSettings.setSttMode('live');
    voiceSettings.setAllowCloudStt(false);
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.liveBeginStream).not.toHaveBeenCalled();
    expect(h.liveTranscribe).not.toHaveBeenCalled();
    expect(h.transcribeCloudOnly).not.toHaveBeenCalled();
    expect(h.transcribeLocal).toHaveBeenCalledTimes(1);
  });

  it('falls back to the RMS detector when Silero returns an unexpected result', async () => {
    h.vadProcess.mockResolvedValue(1 as unknown as number[]);
    await startCall();
    await feed(speech(8));
    await settle();
    // No crash, no request built from the broken detector, call still alive.
    expect(h.speechToText).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('uses the RMS detector (no Silero calls) when Smart detection is switched off', async () => {
    callSettings.setVadMode('rms');
    await startCall();
    await feed(speech(8));
    await settle();
    expect(h.vadReset).not.toHaveBeenCalled();
    expect(h.vadProcess).not.toHaveBeenCalled();
  });

  it('does not feed the detector while Nova speaks when barge-in is off', async () => {
    let finishAnswer: () => void = () => {};
    h.sendMessageStream.mockImplementation(async (_t: string, onChunk: (c: string) => void) => {
      onChunk('Long answer. ');
      await new Promise<void>((r) => (finishAnswer = r));
    });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Long answer. ' });
    h.vadProcess.mockClear();
    h.ttsMock.stop.mockClear();
    await feed(speech(12)); // user (or echo) talking while Nova is speaking
    await settle();
    expect(h.vadProcess).not.toHaveBeenCalled();
    expect(h.ttsMock.stop).not.toHaveBeenCalled();
    finishAnswer();
  });

  it('barge-in: ducks, then stops Nova and keeps only what was heard in the history', async () => {
    callSettings.setBargeIn(true);
    let finishAnswer: () => void = () => {};
    h.sendMessageStream.mockImplementation(async (_t: string, onChunk: (c: string) => void) => {
      onChunk('First sentence. Second sentence. ');
      await new Promise<void>((r) => (finishAnswer = r));
    });

    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    // Nova has started the first sentence only
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'First sentence. ' });
    h.ttsMock.stop.mockClear();

    await feed(speech(4)); // ~128 ms of speech → duck
    await settle();
    expect(h.ttsMock.setVolume).toHaveBeenCalledWith(0.85);
    expect(h.ttsMock.stop).not.toHaveBeenCalled();

    await feed(speech(12)); // sustained → confirmed
    await settle();
    expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
    await openTranscript();
    expect(document.body.textContent).toContain('အဖြေကို စကားပြောခြင်းဖြင့် ရပ်ထားသည်');

    // The user's interruption is answered next; history holds only what Nova actually said.
    h.speechToText.mockResolvedValue({ text: 'wait', note: '' });
    h.sendMessageStream.mockImplementation(async () => {});
    await feed(quiet(30));
    await settle();
    const lastCall = h.sendMessageStream.mock.calls.at(-1)!;
    expect(lastCall[0]).toBe('wait');
    expect(lastCall[2]).toEqual([
      { role: 'user', text: 'hello' },
      { role: 'assistant', text: 'First sentence.' },
    ]);
    expect(lastCall[3].systemPrompt).toContain(
      'The previous Nova answer was interrupted after this spoken text: First sentence.',
    );
    finishAnswer();
  });

  it('smart mode decides a hard stop immediately', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setBargeInMode('smart');
    let streamCall = 0;
    h.liveBeginStream.mockImplementation(() => {
      streamCall++;
      const text = streamCall === 1 ? 'hello' : 'stop';
      return {
        push: vi.fn(),
        finish: vi.fn().mockResolvedValue({
          text,
          connectMs: 20,
          finalMs: 15,
        }),
        abort: vi.fn(),
      };
    });
    let chatCall = 0;
    h.sendMessageStream.mockImplementation(
      async (text: string, onChunk: (chunk: string) => void) => {
        chatCall++;
        onChunk(text === 'stop' ? 'Okay.' : 'Nova answer. ');
        if (chatCall === 1) await new Promise<void>(() => {});
      },
    );

    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Nova answer. ' });
    h.ttsMock.stop.mockClear();

    await feedFull(speech(12));
    await feed(quiet(30));
    await settle();

    // A pure stop command only stops Nova: there is nothing to answer.
    expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
    expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
  });

  it('hang-up aborts the active smart shadow stream', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setBargeInMode('smart');
    const streams: Array<{ abort: Mock }> = [];
    h.liveBeginStream.mockImplementation(() => {
      const stream = {
        push: vi.fn(),
        finish: vi.fn().mockResolvedValue({
          text: 'hello',
          connectMs: 20,
          finalMs: 15,
        }),
        abort: vi.fn(),
      };
      streams.push(stream);
      return stream;
    });
    h.sendMessageStream.mockImplementation(
      async (_text: string, onChunk: (chunk: string) => void) => {
        onChunk('Nova answer. ');
        await new Promise<void>(() => {});
      },
    );

    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Nova answer. ' });

    await feedFull(speech(12));
    await settle();
    expect(streams).toHaveLength(2);

    uiState.isVoiceCallOpen = false;
    await settle();

    expect(streams[1].abort).toHaveBeenCalledTimes(1);
  });

  it('smart mode does not mark a completed Nova answer as interrupted', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setBargeInMode('smart');
    let streamCall = 0;
    h.liveBeginStream.mockImplementation(() => {
      streamCall++;
      const text = streamCall === 1 ? 'hello' : 'continue';
      return {
        push: vi.fn(),
        finish: vi.fn().mockResolvedValue({
          text,
          connectMs: 20,
          finalMs: 15,
        }),
        abort: vi.fn(),
      };
    });
    let finishInitialAnswer: () => void = () => {};
    let finishSmartAnswer: () => void = () => {};
    let chatCall = 0;
    h.sendMessageStream.mockImplementation(
      async (_text: string, onChunk: (chunk: string) => void) => {
        chatCall++;
        if (chatCall === 1) {
          onChunk('Nova answer. ');
          await new Promise<void>((resolve) => (finishInitialAnswer = resolve));
        } else {
          await new Promise<void>((resolve) => (finishSmartAnswer = resolve));
          onChunk('New answer. ');
        }
      },
    );

    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Nova answer. ' });

    await feedFull(speech(12));
    await feed(quiet(30));
    await settle();
    finishInitialAnswer();
    await settle();
    h.ttsMock.isSpeaking = false;
    finishSmartAnswer();
    await settle();

    expect(document.body.textContent).not.toContain('[interrupted by the user]');
  });

  it('barge-in in Live mode streams the buffered interruption speech into liveBeginStream', async () => {
    voiceSettings.setSttMode('live');
    callSettings.setBargeIn(true);
    let finishAnswer: () => void = () => {};
    h.sendMessageStream.mockImplementation(async (_t: string, onChunk: (c: string) => void) => {
      onChunk('First sentence. Second sentence. ');
      await new Promise<void>((r) => (finishAnswer = r));
    });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'First sentence. ' });
    h.liveBeginStream.mockClear();

    await feed(speech(12)); // triggers duck -> interrupt (280 ms)
    await settle();
    expect(h.liveBeginStream).toHaveBeenCalledTimes(1);
    const stream = h.liveBeginStream.mock.results[0].value;
    expect(stream.push).toHaveBeenCalled();

    await feed(quiet(30));
    await settle();
    expect(stream.finish).toHaveBeenCalledTimes(1);
    finishAnswer();
  });

  it('falls back from an empty Live transcript without calling direct audio', async () => {
    voiceSettings.setSttMode('live');
    h.liveBeginStream.mockImplementation(() => ({
      push: vi.fn(),
      finish: vi.fn().mockResolvedValue({
        text: '',
        connectMs: 20,
        finalMs: 45,
        model: 'gemini-3.5-transcribe-live',
      }),
      abort: vi.fn(),
    }));
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();

    expect(h.liveBeginStream).toHaveBeenCalledTimes(1);
    expect(h.speechToText).toHaveBeenCalledTimes(1);
    expect(h.directAudio).not.toHaveBeenCalled();
    expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
  });

  it('barge-in: a short blip restores the volume and does not interrupt', async () => {
    callSettings.setBargeIn(true);
    h.sendMessageStream.mockImplementation(async (_t: string, onChunk: (c: string) => void) => {
      onChunk('Answer. ');
      await new Promise<void>(() => {});
    });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Answer. ' });
    h.ttsMock.stop.mockClear();
    await feed([...speech(4), ...quiet(30)]);
    await settle();
    expect(h.ttsMock.setVolume).toHaveBeenCalledWith(0.85);
    expect(h.ttsMock.setVolume).toHaveBeenLastCalledWith(1, 120);
    expect(h.ttsMock.stop).not.toHaveBeenCalled();
  });

  it('keeps Silero state when Nova finishes speaking during user speech', async () => {
    callSettings.setBargeIn(true);
    let finishAnswer: () => void = () => {};
    h.sendMessageStream.mockImplementation(async (_t: string, onChunk: (c: string) => void) => {
      onChunk('Answer. ');
      await new Promise<void>((r) => (finishAnswer = r));
    });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'Answer. ' });
    h.vadReset.mockClear();
    await feed(speech(4));
    await settle();
    expect(h.ttsMock.setVolume).toHaveBeenCalledWith(0.85);

    finishAnswer();
    await settle();
    expect(h.vadReset).not.toHaveBeenCalled();
    expect(h.ttsMock.setVolume).toHaveBeenLastCalledWith(1, 120);
  });

  it('merges a second utterance into one request when speech resumes while Gemini is still thinking', async () => {
    let releaseFirst: () => void = () => {};
    let call = 0;
    h.sendMessageStream.mockImplementation(
      async (_t: string, _c: unknown, _h: unknown, opts: { signal: AbortSignal }) => {
        call++;
        if (call === 1) {
          await new Promise<void>((_, reject) => {
            releaseFirst = () =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            opts.signal.addEventListener('abort', releaseFirst);
          });
        }
      },
    );
    h.speechToText
      .mockResolvedValueOnce({ text: 'first part', note: '' })
      .mockResolvedValueOnce({ text: 'second part', note: '' });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    expect(call).toBe(1); // thinking, no answer yet
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    expect(call).toBe(2);
    expect(h.sendMessageStream.mock.calls[1][0]).toBe('first part second part');
  });

  it('merges two utterances into one speech-to-text request when speech resumes during transcription', async () => {
    let abortFirst: () => void = () => {};
    h.speechToText
      .mockImplementationOnce(
        (_p: Float32Array, _r: number, signal: AbortSignal) =>
          new Promise((resolve) => {
            abortFirst = () => resolve({ text: '', note: '' });
            signal.addEventListener('abort', abortFirst);
          }),
      )
      .mockResolvedValueOnce({ text: 'both parts', note: '' });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    expect(h.speechToText).toHaveBeenCalledTimes(2);
    const first = h.speechToText.mock.calls[0][0] as Float32Array;
    const second = h.speechToText.mock.calls[1][0] as Float32Array;
    expect(second.length).toBeGreaterThan(first.length); // audio of both utterances
    expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
    expect(h.sendMessageStream.mock.calls[0][0]).toBe('both parts');
  });

  it('re-sends the cancelled Gemini request when the "continuation" turns out to be noise', async () => {
    let call = 0;
    h.sendMessageStream.mockImplementation(
      async (_t: string, _c: unknown, _h: unknown, opts: { signal: AbortSignal }) => {
        call++;
        if (call === 1) {
          await new Promise<void>((_, reject) =>
            opts.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            ),
          );
        }
      },
    );
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    expect(call).toBe(1); // thinking
    await feed([...speech(4), ...quiet(30)]); // a click / cough, not a real continuation
    await settle();
    expect(call).toBe(2);
    expect(h.sendMessageStream.mock.calls[1][0]).toBe('hello');
    expect(h.speechToText).toHaveBeenCalledTimes(1); // no second speech-to-text for text-only resend
  });

  it('re-runs the cancelled speech-to-text when the "continuation" turns out to be noise', async () => {
    h.speechToText
      .mockImplementationOnce(
        (_p: Float32Array, _r: number, signal: AbortSignal) =>
          new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve({ text: '', note: '' })),
          ),
      )
      .mockResolvedValueOnce({ text: 'resent', note: '' });
    await startCall();
    await feed([...speech(12), ...quiet(30)]);
    await settle();
    await feed([...speech(4), ...quiet(30)]);
    await settle();
    expect(h.speechToText).toHaveBeenCalledTimes(2);
    const first = h.speechToText.mock.calls[0][0] as Float32Array;
    const second = h.speechToText.mock.calls[1][0] as Float32Array;
    expect(second.length).toBe(first.length); // the original audio, unchanged
    expect(h.sendMessageStream.mock.calls[0][0]).toBe('resent');
  });

  describe('smart barge-in', () => {
    type Shadow = {
      push: Mock;
      abort: Mock;
      finish: Mock;
      resolve: (text: string) => void;
      onInterim?: (text: string) => void;
    };
    let shadows: Shadow[];
    let finishTurn: () => void;
    let classify: (onChunk: (c: string) => void) => Promise<void>;

    /** A frame loud enough to pass the echo-floor gate (about -14 dBFS); sample 0 still carries the VAD probability. */
    const loudFrame = (p: number) => {
      const out = new Float32Array(FRAME).fill(0.2);
      out[0] = p;
      return out;
    };
    const feedLoud = async (n: number) => {
      for (let i = 0; i < n; i++) {
        workletPort.onmessage?.({ data: loudFrame(0.9) });
        await new Promise((r) => setTimeout(r, 0));
      }
    };

    async function startSmartCall() {
      voiceSettings.setSttMode('live');
      callSettings.setBargeIn(true);
      callSettings.setBargeInMode('smart');
      shadows = [];
      let streamCount = 0;
      h.liveBeginStream.mockImplementation((opts?: { onInterim?: (text: string) => void }) => {
        streamCount += 1;
        if (streamCount === 1) {
          return {
            push: vi.fn(),
            abort: vi.fn(),
            finish: vi.fn().mockResolvedValue({ text: 'hello', connectMs: 1, finalMs: 1 }),
          };
        }
        const shadow = { onInterim: opts?.onInterim } as Shadow;
        shadow.push = vi.fn();
        shadow.abort = vi.fn();
        shadow.finish = vi.fn(
          () =>
            new Promise((resolve) => {
              shadow.resolve = (text: string) => resolve({ text, connectMs: 1, finalMs: 1 });
            }),
        );
        shadows.push(shadow);
        return shadow;
      });
      classify = async () => {};
      h.sendMessageStream.mockImplementation(
        async (
          _t: string,
          onChunk: (c: string) => void,
          _h: unknown,
          opts?: { systemPrompt?: string },
        ) => {
          if (opts?.systemPrompt?.includes('smart barge-in classifier')) {
            await classify(onChunk);
            return;
          }
          onChunk('First sentence. Second sentence. ');
          await new Promise<void>((r) => (finishTurn = r));
        },
      );
      await startCall();
      await feed([...speech(12), ...quiet(30)]);
      await settle();
      // Nova has started speaking the first sentence only.
      h.ttsMock.onSentence?.({ type: 'start', index: 0, text: 'First sentence. ' });
      h.ttsMock.stop.mockClear();
      h.ttsMock.setGain.mockClear();
      h.sendMessageStream.mockClear();
    }

    /** The user talks over Nova; the capture ends with `text` as the final transcript. */
    async function interruptWith(text: string) {
      await feedLoud(12);
      await settle();
      expect(shadows).toHaveLength(1);
      await feed(quiet(30));
      await settle();
      shadows[0].resolve(text);
      await settle();
    }

    it('aborts the classifier stream after a valid early verdict', async () => {
      await startSmartCall();
      let classifierSignal: AbortSignal | undefined;
      h.sendMessageStream.mockImplementation(
        async (
          _text: string,
          onChunk: (chunk: string) => void,
          _history: unknown,
          options?: { systemPrompt?: string; signal?: AbortSignal },
        ) => {
          if (options?.systemPrompt?.includes('smart barge-in classifier')) {
            classifierSignal = options.signal;
            onChunk(
              JSON.stringify({
                decision: 'ANSWER',
                confidence: 0.99,
                reason: 'Directly addressed to Nova.',
                transcript: 'what time is it?',
              }),
            );
            await new Promise<void>((resolve) => {
              if (classifierSignal?.aborted) resolve();
              else classifierSignal?.addEventListener('abort', () => resolve(), { once: true });
            });
          } else {
            onChunk('Answer.');
          }
        },
      );

      await interruptWith('What time is it?');

      expect(classifierSignal?.aborted).toBe(true);
      expect(h.sendMessageStream).toHaveBeenCalledTimes(2);
      finishTurn();
    });

    it('answers an uncertain interruption when Nova already finished speaking', async () => {
      await startSmartCall();
      let releaseClassifier!: () => void;
      const classifierGate = new Promise<void>((resolve) => (releaseClassifier = resolve));
      classify = async (onChunk) => {
        await classifierGate;
        onChunk(
          JSON.stringify({
            decision: 'ANSWER',
            confidence: 0.4,
            reason: 'Unsure whether this is for Nova.',
            transcript: 'and what about tomorrow?',
          }),
        );
      };
      let answered = '';
      h.sendMessageStream.mockImplementation(
        async (
          _t: string,
          onChunk: (c: string) => void,
          _h: unknown,
          opts?: { systemPrompt?: string },
        ) => {
          if (opts?.systemPrompt?.includes('smart barge-in classifier')) {
            await classify(onChunk);
            return;
          }
          answered = 'Tomorrow is sunny.';
          onChunk(answered);
        },
      );

      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();
      // Nova finishes her reply while the classifier is still deciding.
      h.ttsMock.isSpeaking = false;
      finishTurn();
      await settle();
      h.ttsMock.push.mockClear();
      shadows[0].resolve('and what about tomorrow?');
      await settle();
      releaseClassifier();
      await settle();

      expect(answered).toBe('Tomorrow is sunny.');
      expect(h.ttsMock.push.mock.calls.map((call: unknown[]) => String(call[0])).join('')).toBe(
        'Tomorrow is sunny.',
      );
    });

    it('sanitizes streamed smart answers before TTS, UI, and history', async () => {
      await startSmartCall();
      h.ttsMock.push.mockClear();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'ANSWER',
            confidence: 0.99,
            reason: 'Directly addressed to Nova.',
            transcript: 'what time is it?',
          }),
        );
      h.sendMessageStream.mockImplementation(
        async (
          _text: string,
          onChunk: (chunk: string) => void,
          _history: unknown,
          options?: { systemPrompt?: string },
        ) => {
          if (options?.systemPrompt?.includes('smart barge-in classifier')) {
            await classify(onChunk);
          } else {
            onChunk('[overheard, not ');
            onChunk('addressed to you] Smart reply.');
          }
        },
      );

      await interruptWith('What time is it?');

      const answerCall = h.sendMessageStream.mock.calls.find(
        (call: unknown[]) =>
          !(call[3] as { systemPrompt?: string } | undefined)?.systemPrompt?.includes(
            'smart barge-in classifier',
          ),
      );
      expect(answerCall?.[2]).toEqual([
        { role: 'user', text: 'hello' },
        { role: 'assistant', text: 'First sentence.' },
      ]);
      expect(answerCall?.[3].systemPrompt).toContain(
        'The previous Nova answer was interrupted after this spoken text: First sentence.',
      );
      expect(h.ttsMock.push.mock.calls.map((call: unknown[]) => String(call[0])).join('')).toBe(
        'Smart reply.',
      );
      await openCaptions();
      expect(document.body.textContent).toContain('Smart reply.');
      expect(document.body.textContent).not.toContain('[overheard');
      finishTurn();
    });

    it('opens a shadow capture without stopping Nova and ducks her volume', async () => {
      await startSmartCall();
      await feedLoud(12);
      await settle();
      expect(shadows).toHaveLength(1);
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(h.ttsMock.setVolume).toHaveBeenCalledWith(0.85, 120);
      finishTurn();
    });

    it('keeps smart barge-in for cloud STT instead of silently falling back to classic', async () => {
      await startSmartCall();
      voiceSettings.setSttMode('cloud');
      h.ttsMock.stop.mockClear();

      await feedLoud(12);
      await settle();

      expect(shadows).toHaveLength(0);
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      finishTurn();
    });

    it('falls back from a failed Live stream once and makes a normal STORE decision', async () => {
      await startSmartCall();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'STORE',
            confidence: 0.99,
            reason: 'Nearby appointment detail.',
            transcript: 'appointment tomorrow',
          }),
        );
      await feedLoud(12);
      await settle();
      expect(shadows).toHaveLength(1);
      shadows[0].finish.mockRejectedValueOnce(new Error('socket failed'));
      await feed(quiet(30));
      await settle();

      expect(h.routerTranscribe).toHaveBeenCalledTimes(1);
      expect(h.routerTranscribe.mock.calls[0]?.[3]).toEqual(['live']);
      await openTranscript();
      expect(document.body.textContent).toContain('overheard memory (1)');
      finishTurn();
    });

    it('transcribed hard-stop words from a non-streaming provider stop Nova', async () => {
      await startSmartCall();
      voiceSettings.setSttMode('local');
      h.transcribeLocal.mockResolvedValue('wait');
      h.ttsMock.stop.mockClear();

      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();

      expect(h.transcribeLocal).toHaveBeenCalled();
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
      finishTurn();
    });

    it('transcribed cloud hard-stop words stop Nova without a Live stream', async () => {
      await startSmartCall();
      voiceSettings.setSttMode('cloud');
      h.speechToText.mockResolvedValue({ text: 'stop', note: '' });
      h.ttsMock.stop.mockClear();

      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();

      expect(h.transcribeCloudOnly).toHaveBeenCalled();
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
      finishTurn();
    });

    it('restores volume and keeps Nova speaking when all interruption STT providers fail', async () => {
      await startSmartCall();
      voiceSettings.setSttMode('local');
      h.routerTranscribe.mockRejectedValue(new Error('stt_all_failed'));
      h.ttsMock.setGain.mockClear();

      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();

      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(h.ttsMock.isSpeaking).toBe(true);
      expect(h.ttsMock.setGain).toHaveBeenLastCalledWith(1.15, 120);
      finishTurn();
    });

    it('a pure stop command stops Nova right away, with no model request', async () => {
      await startSmartCall();
      await interruptWith('Stop.');
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
      expect(h.sendMessageStream).not.toHaveBeenCalled();
      finishTurn();
    });

    it('stops Nova from the interim transcript, before the user has finished talking', async () => {
      await startSmartCall();
      await feedLoud(12);
      await settle();
      shadows[0].onInterim?.('stop');
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
      await feed(quiet(30));
      await settle();
      shadows[0].resolve('Stop');
      await settle();
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
      expect(h.sendMessageStream).not.toHaveBeenCalled();
      finishTurn();
    });

    it('"stop, <request>" stops Nova and answers only the request', async () => {
      await startSmartCall();
      h.sendMessageStream.mockImplementation(async (_t: string, onChunk: (c: string) => void) => {
        onChunk('Sure. ');
      });
      await interruptWith('Stop, what time is it?');
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
      expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
      expect(h.sendMessageStream.mock.calls[0][0]).toBe('what time is it?');
      expect(h.sendMessageStream.mock.calls[0][2]).toEqual([
        { role: 'user', text: 'hello' },
        { role: 'assistant', text: 'First sentence.' },
      ]);
      expect(h.sendMessageStream.mock.calls[0][3].systemPrompt).toContain(
        'The previous Nova answer was interrupted after this spoken text: First sentence.',
      );
      finishTurn();
    });

    it('stores useful speech from someone else while Nova keeps talking', async () => {
      await startSmartCall();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'STORE',
            confidence: 0.95,
            reason: 'Useful nearby information.',
            transcript: 'pass me the salt',
          }),
        );
      await interruptWith('pass me the salt');
      expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
      expect(h.sendMessageStream.mock.calls[0][3].systemPrompt).toContain(
        'decision must be ANSWER, STORE, or IGNORE',
      );
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(h.ttsMock.setGain).toHaveBeenLastCalledWith(1.15, 120);
      await openTranscript();
      expect(document.body.textContent).toContain('overheard memory (1): pass me the salt');
      finishTurn();
    });

    it('does not store a confident Smart Barge-in IGNORE', async () => {
      await startSmartCall();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'IGNORE',
            confidence: 0.95,
            reason: 'Unrelated noise.',
            transcript: 'random background noise',
          }),
        );
      await interruptWith('random background noise');
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(document.body.textContent).not.toContain('overheard memory (1)');
      finishTurn();
    });

    it('stores low-confidence Smart Barge-in speech without stopping Nova', async () => {
      await startSmartCall();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'ANSWER',
            confidence: 0.649,
            reason: 'Uncertain addressee.',
            transcript: 'maybe useful speech',
          }),
        );
      await interruptWith('maybe useful speech');
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      await openTranscript();
      expect(document.body.textContent).toContain('overheard memory (1): maybe useful speech');
      finishTurn();
    });

    it('a related question stops Nova and is answered straight away', async () => {
      await startSmartCall();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'ANSWER',
            confidence: 0.95,
            reason: 'The user directly addressed Nova.',
            transcript: 'what do you mean by second?',
          }),
        );
      h.sendMessageStream.mockImplementation(
        async (
          _t: string,
          onChunk: (c: string) => void,
          _h: unknown,
          opts?: { systemPrompt?: string },
        ) => {
          if (opts?.systemPrompt?.includes('smart barge-in classifier')) {
            await classify(onChunk);
            return;
          }
          onChunk('Sure, here is more.');
        },
      );
      await interruptWith('what do you mean by second?');
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(1);
      expect(h.ttsMock.push).toHaveBeenCalledWith('Sure, here is more.');
      const prompt = h.sendMessageStream.mock.calls[0][0] as string;
      expect(prompt).toContain('Previous user question: hello');
      expect(prompt).toContain('New utterance: what do you mean by second?');
      finishTurn();
    });

    it('does not stop or duplicate history when Nova already finished before the decision', async () => {
      await startSmartCall();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'ANSWER',
            confidence: 0.95,
            reason: 'The user directly addressed Nova.',
            transcript: 'and one more thing',
          }),
        );
      h.sendMessageStream.mockImplementation(
        async (
          _t: string,
          onChunk: (c: string) => void,
          _h: unknown,
          opts?: { systemPrompt?: string },
        ) => {
          if (opts?.systemPrompt?.includes('smart barge-in classifier')) {
            await classify(onChunk);
            return;
          }
          onChunk('Here you go.');
        },
      );
      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();
      finishTurn(); // Nova's first answer ends while the capture is still being transcribed
      await settle();
      h.ttsMock.isSpeaking = false;
      shadows[0].resolve('and one more thing');
      await settle();
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(h.ttsMock.push).toHaveBeenCalledWith('Here you go.');
    });

    it('dry-run previews STORE without mutating memory or interrupting TTS', async () => {
      await startSmartCall();
      callSettings.setSmartBargeInDryRun(true);
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'STORE',
            confidence: 0.95,
            reason: 'Useful nearby information.',
            transcript: 'the appointment is tomorrow',
          }),
        );
      await interruptWith('the appointment is tomorrow');
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(h.ttsMock.push).not.toHaveBeenCalledWith(expect.stringContaining('Sure'));
      expect(h.sendMessageStream).toHaveBeenCalledTimes(1);
      expect(h.sendMessageStream.mock.calls[0][3]).toEqual(
        expect.objectContaining({
          systemPrompt: expect.stringContaining('smart barge-in classifier'),
        }),
      );
      expect(h.ttsMock.setGain).toHaveBeenLastCalledWith(1.15, 120);
      await openTranscript();
      expect(document.body.textContent).toContain('dry-run memory preview');
      expect(document.body.textContent).not.toContain('overheard memory (1)');
      finishTurn();
    });

    it('injects stored speech into a subsequent ANSWER systemPrompt', async () => {
      await startSmartCall();
      classify = async (onChunk) =>
        onChunk(
          JSON.stringify({
            decision: 'STORE',
            confidence: 0.92,
            reason: 'Useful context',
            transcript: 'အခန်းထဲမှာ ၂၅ ဒီဂရီ ရှိတယ်',
          }),
        );
      await interruptWith('အခန်းထဲမှာ ၂၅ ဒီဂရီ ရှိတယ်');
      expect(h.ttsMock.stop).not.toHaveBeenCalled();

      const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 2_500);
      try {
        classify = async (onChunk) =>
          onChunk(
            JSON.stringify({
              decision: 'ANSWER',
              confidence: 0.95,
              reason: 'Direct Burmese question',
              transcript: 'အခန်းအပူချိန် ဘယ်လောက်လဲ',
            }),
          );
        h.sendMessageStream.mockImplementation(
          async (
            _t: string,
            onChunk: (c: string) => void,
            _h: unknown,
            opts?: { systemPrompt?: string },
          ) => {
            if (opts?.systemPrompt?.includes('smart barge-in classifier')) {
              await classify(onChunk);
              return;
            }
            onChunk('၂၅ ဒီဂရီ ရှိပါတယ်။');
          },
        );
        await feedLoud(12);
        await settle();
        await feed(quiet(30));
        await settle();
        shadows[1].resolve('အခန်းအပူချိန် ဘယ်လောက်လဲ');
        await vi.waitFor(() => expect(h.ttsMock.push).toHaveBeenCalledWith('၂၅ ဒီဂရီ ရှိပါတယ်။'));

        const answerCall = h.sendMessageStream.mock.calls.at(-1)!;
        expect(answerCall[3].systemPrompt).toContain('- အခန်းထဲမှာ ၂၅ ဒီဂရီ ရှိတယ်');
        expect(h.ttsMock.push).toHaveBeenCalledWith('၂၅ ဒီဂရီ ရှိပါတယ်။');
        finishTurn();
      } finally {
        nowSpy.mockRestore();
      }
    });

    it('handles multiple overlapping utterances without losing turns or restoring volume prematurely', async () => {
      await startSmartCall();
      let releaseFirst!: () => void;
      let classifyCount = 0;
      classify = async (onChunk) => {
        classifyCount += 1;
        if (classifyCount === 1) {
          await new Promise<void>((r) => (releaseFirst = r));
          onChunk(
            JSON.stringify({
              decision: 'STORE',
              confidence: 0.9,
              reason: 'First was overheard',
              transcript: 'first overheard',
            }),
          );
          return;
        }
        onChunk(
          JSON.stringify({
            decision: 'STORE',
            confidence: 0.91,
            reason: 'Second was overheard',
            transcript: 'second overheard',
          }),
        );
      };

      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();
      shadows[0].resolve('first overheard');
      await settle();

      await feedLoud(12);
      await settle();
      expect(shadows).toHaveLength(2);
      h.ttsMock.setGain.mockClear();

      releaseFirst();
      await settle();
      // Volume must NOT be restored while the second utterance is still active.
      expect(h.ttsMock.setGain).not.toHaveBeenCalledWith(1.15, 120);

      await feed(quiet(30));
      await settle();
      shadows[1].resolve('second overheard');
      await settle();
      expect(h.ttsMock.setGain).toHaveBeenLastCalledWith(1.15, 120);
      finishTurn();
    });

    it('prevents a stale classification from cancelling a newer TTS session', async () => {
      await startSmartCall();
      let releaseStale!: () => void;
      let classifyCount = 0;
      classify = async (onChunk) => {
        classifyCount += 1;
        if (classifyCount === 1) {
          await new Promise<void>((r) => (releaseStale = r));
          onChunk(
            JSON.stringify({
              decision: 'ANSWER',
              confidence: 0.96,
              reason: 'Stale answer',
              transcript: 'old question',
            }),
          );
          return;
        }
        onChunk(
          JSON.stringify({
            decision: 'ANSWER',
            confidence: 0.97,
            reason: 'Newer answer',
            transcript: 'new question',
          }),
        );
      };
      h.sendMessageStream.mockImplementation(
        async (
          _t: string,
          onChunk: (c: string) => void,
          _h: unknown,
          opts?: { systemPrompt?: string },
        ) => {
          if (opts?.systemPrompt?.includes('smart barge-in classifier')) {
            await classify(onChunk);
            return;
          }
          onChunk('New answer.');
        },
      );

      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();
      shadows[0].resolve('old question');
      await settle();

      await feedLoud(12);
      await settle();
      await feed(quiet(30));
      await settle();
      shadows[1].resolve('new question');
      await settle();

      const stopCallsAfterNewAnswer = h.ttsMock.stop.mock.calls.length;
      releaseStale();
      await settle();
      expect(h.ttsMock.stop).toHaveBeenCalledTimes(stopCallsAfterNewAnswer);
      finishTurn();
    });

    it('drops echo transcript matching Nova spoken sentences without calling classifier', async () => {
      await startSmartCall();
      await interruptWith('First sentence.');
      expect(h.sendMessageStream).not.toHaveBeenCalled();
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(h.ttsMock.setGain).toHaveBeenLastCalledWith(1.15, 120);
      finishTurn();
    });

    it('preserves speech in memory and recovers when the classifier fails', async () => {
      await startSmartCall();
      classify = async () => {
        throw new Error('Classifier network failure');
      };
      await interruptWith('something failed');
      expect(h.ttsMock.stop).not.toHaveBeenCalled();
      expect(h.ttsMock.setGain).toHaveBeenLastCalledWith(1.15, 120);
      await openTranscript();
      expect(document.body.textContent).toContain('overheard memory (1): something failed');
      finishTurn();
    });
  });
});
