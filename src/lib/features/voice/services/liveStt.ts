import { GoogleGenAI, Modality } from '@google/genai';
import type { LiveCallbacks, LiveServerMessage, Session } from '@google/genai';
import { getApiKey } from '$lib/features/chat/services/geminiService';

const MODEL = 'gemini-transcribe-live-1';
const SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 1_600;
const REQUEST_TIMEOUT_MS = 20_000;
const BREAKER_FAILURES = 2;
const BREAKER_MS = 60_000;

export interface LiveSttResult {
  text: string;
  connectMs: number;
  firstInterimMs?: number;
  finalMs: number;
}

interface LiveSttConnection {
  session: Session;
}

interface PendingTranscription {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  transcript: string;
  timer: ReturnType<typeof setTimeout>;
  firstInterimMs?: number;
  sentAt: number;
}

interface LiveSttDependencies {
  getApiKey: () => Promise<string>;
  connect: (apiKey: string, handle: string | undefined, callbacks: LiveCallbacks) => Promise<Session>;
  timeoutMs?: number;
}

export function resamplePcm(
  samples: Float32Array,
  inputRate: number,
  outputRate = SAMPLE_RATE,
): Float32Array {
  if (!Number.isFinite(inputRate) || inputRate <= 0 || !Number.isFinite(outputRate) || outputRate <= 0) {
    throw new Error('Audio sample rate must be a positive number.');
  }
  if (inputRate === outputRate) return samples;

  const outputLength = Math.floor((samples.length * outputRate) / inputRate);
  const output = new Float32Array(outputLength);
  if (inputRate < outputRate) {
    for (let i = 0; i < outputLength; i++) {
      const position = (i * inputRate) / outputRate;
      const left = Math.floor(position);
      const fraction = position - left;
      const right = Math.min(left + 1, samples.length - 1);
      output[i] = samples[left] * (1 - fraction) + samples[right] * fraction;
    }
    return output;
  }

  const ratio = inputRate / outputRate;
  for (let i = 0; i < outputLength; i++) {
    const start = i * ratio;
    const end = Math.min((i + 1) * ratio, samples.length);
    let weighted = 0;
    let weight = 0;
    for (let source = Math.floor(start); source < end; source++) {
      const overlap = Math.min(source + 1, end) - Math.max(source, start);
      weighted += samples[source] * overlap;
      weight += overlap;
    }
    output[i] = weight ? weighted / weight : 0;
  }
  return output;
}

function toBase64Pcm(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function abortError(): Error {
  return Object.assign(new Error('The Live STT request was cancelled.'), { name: 'AbortError' });
}

export function createLiveStt(deps: LiveSttDependencies) {
  let connection: LiveSttConnection | null = null;
  let sessionHandle: string | undefined;
  let reconnect = false;
  let connectionVersion = 0;
  let pending: PendingTranscription | null = null;
  let consecutiveFailures = 0;
  let blockedUntil = 0;

  function clearPending(request: PendingTranscription) {
    clearTimeout(request.timer);
    pending = null;
  }

  function failPending(message: string) {
    if (!pending) return;
    const request = pending;
    clearPending(request);
    request.reject(new Error(message));
  }

  function disconnect() {
    connectionVersion++;
    const active = connection;
    connection = null;
    if (!active) return;
    try {
      active.session.close();
    } catch {
      // The socket may already have closed.
    }
  }

  async function connectSession(): Promise<number> {
    const startedAt = performance.now();
    const apiKey = (await deps.getApiKey()).trim();
    if (!apiKey) throw new Error('Gemini API key is missing.');

    const open = async (handle?: string): Promise<LiveSttConnection> => {
      const version = ++connectionVersion;
      let setupResolve!: () => void;
      let setupReject!: (error: Error) => void;
      let wasClosed = false;
      const setup = new Promise<void>((resolve, reject) => {
        setupResolve = resolve;
        setupReject = reject;
      });
      void setup.catch(() => undefined);
      let candidate: Session | undefined;
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timedOutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          const error = new Error('Live STT setup timed out.');
          setupReject(error);
          reject(error);
        }, deps.timeoutMs ?? REQUEST_TIMEOUT_MS);
      });

      const callbacks: LiveCallbacks = {
        onmessage: (message: LiveServerMessage) => {
          if (version !== connectionVersion) return;
          if (message.setupComplete) setupResolve();
          const update = message.sessionResumptionUpdate;
          if (update?.resumable && update.newHandle) sessionHandle = update.newHandle;
          if (message.goAway) reconnect = true;

          const content = message.serverContent;
          if (!content || !pending) return;
          if (content.interimInputTranscription?.text && pending.firstInterimMs === undefined) {
            pending.firstInterimMs = performance.now() - pending.sentAt;
          }
          if (content.inputTranscription) {
            pending.transcript = content.inputTranscription.text ?? '';
            const request = pending;
            clearPending(request);
            request.resolve(request.transcript.trim());
          }
        },
        onerror: () => {
          if (version !== connectionVersion) return;
          reconnect = true;
          setupReject(new Error('Live STT connection failed.'));
          failPending('Live STT connection failed.');
        },
        onclose: () => {
          if (version !== connectionVersion) return;
          wasClosed = true;
          setupReject(new Error('Live STT connection closed before setup completed.'));
          if (candidate && connection?.session === candidate) connection = null;
          failPending('Live STT connection closed.');
        },
      };

      try {
        const connectPromise = deps.connect(apiKey, handle, callbacks).then((session) => {
          if (timedOut) session.close();
          return session;
        });
        candidate = await Promise.race([connectPromise, timedOutPromise]);
        if (candidate.setupComplete) setupResolve();
        await Promise.race([setup, timedOutPromise]);
        if (wasClosed) throw new Error('Live STT connection closed before setup completed.');
        if (version !== connectionVersion) throw new Error('Live STT connection was replaced.');
        return { session: candidate };
      } catch (error) {
        timedOut = true;
        connectionVersion++;
        try {
          candidate?.close();
        } catch {
          // The socket may already have closed.
        }
        throw error;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    };

    if (connection && !reconnect) {
      return 0;
    }
    disconnect();
    reconnect = false;
    try {
      connection = await open(sessionHandle);
    } catch (error) {
      if (!sessionHandle) throw error;
      sessionHandle = undefined;
      connection = await open();
    }
    return Math.round(performance.now() - startedAt);
  }

  async function transcribe(
    pcm: Float32Array,
    sampleRate: number,
    signal?: AbortSignal,
  ): Promise<LiveSttResult> {
    if (signal?.aborted) throw abortError();
    if (pending) throw new Error('Live STT is already processing an utterance.');
    if (Date.now() < blockedUntil) throw new Error('Live STT is temporarily unavailable.');

    const audio = resamplePcm(pcm, sampleRate);
    if (!audio.length || !audio.some((value) => Math.abs(value) > 0.01)) {
      throw new Error('No speech audio was captured.');
    }

    let connectMs: number;
    try {
      connectMs = await connectSession();
    } catch {
      consecutiveFailures++;
      if (consecutiveFailures >= BREAKER_FAILURES) {
        blockedUntil = Date.now() + BREAKER_MS;
        consecutiveFailures = 0;
      }
      throw new Error('Live STT connection failed.');
    }
    if (signal?.aborted) throw abortError();
    if (!connection) {
      disconnect();
      throw new Error('Live STT connection is not open.');
    }

    const sentAt = performance.now();
    let request!: PendingTranscription;
    const result = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        clearPending(request);
        sessionHandle = undefined;
        reconnect = true;
        disconnect();
        reject(new Error('Live STT transcription timed out.'));
      }, deps.timeoutMs ?? REQUEST_TIMEOUT_MS);
      request = { resolve, reject, transcript: '', timer, sentAt };
      pending = request;
    });
    const onAbort = () => {
      if (pending !== request) return;
      clearPending(request);
      sessionHandle = undefined;
      reconnect = true;
      disconnect();
      request.reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      for (let offset = 0; offset < audio.length; offset += CHUNK_SAMPLES) {
        if (signal?.aborted) throw abortError();
        const chunk = audio.subarray(offset, Math.min(offset + CHUNK_SAMPLES, audio.length));
        connection.session.sendRealtimeInput({
          audio: { data: toBase64Pcm(chunk), mimeType: 'audio/pcm;rate=16000' },
        });
      }
      connection.session.sendRealtimeInput({ audioStreamEnd: true });
      const text = await result;
      consecutiveFailures = 0;
      return {
        text,
        connectMs,
        firstInterimMs: request.firstInterimMs,
        finalMs: Math.round(performance.now() - sentAt),
      };
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        sessionHandle = undefined;
        reconnect = true;
        disconnect();
        consecutiveFailures++;
        if (consecutiveFailures >= BREAKER_FAILURES) {
          blockedUntil = Date.now() + BREAKER_MS;
          consecutiveFailures = 0;
        }
      }
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (pending === request) clearPending(request);
    }
  }

  return {
    transcribe,
    reset() {
      if (pending) {
        const request = pending;
        clearPending(request);
        request.reject(abortError());
      }
      disconnect();
      sessionHandle = undefined;
      reconnect = false;
      consecutiveFailures = 0;
      blockedUntil = 0;
    },
  };
}

export const liveStt = createLiveStt({
  getApiKey,
  connect: async (apiKey, handle, callbacks) => {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
    return ai.live.connect({
      model: MODEL,
      config: {
        responseModalities: [Modality.TEXT],
        inputAudioTranscription: { languageCodes: [] },
        sessionResumption: { ...(handle ? { handle } : {}) },
      },
      callbacks,
    });
  },
});

export const resetLiveStt = () => liveStt.reset();
