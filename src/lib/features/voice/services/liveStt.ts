import { GoogleGenAI, Modality } from '@google/genai';
import type { LiveCallbacks, LiveConnectConfig, LiveServerMessage, Session } from '@google/genai';
import { getApiKey } from '$lib/features/chat/services/geminiService';
import { count } from './callMetrics';

export const LIVE_MODELS = [
  'gemini-3.5-transcribe-live',
  'gemini-transcribe-live-1',
] as const;
export type LiveModel = (typeof LIVE_MODELS)[number];
const SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 1_600;
const CONNECT_TIMEOUT_MS = 12_000;
const CONNECT_RETRIES = 1;
const RETRY_DELAY_MS = 500;
const BREAKER_FAILURES = 2;
const BREAKER_MS = 60_000;
const OVERALL_DEADLINE_MS = 15_000;
const MODEL_COOLDOWN_MS = {
  quota: 60_000,
  missing: 600_000,
  server: 30_000,
} as const;

export interface LiveSttResult {
  text: string;
  connectMs: number;
  firstInterimMs?: number;
  finalMs: number;
  model: LiveModel;
}

function modelErrorKind(error: unknown): keyof typeof MODEL_COOLDOWN_MS | null {
  const value = error && typeof error === 'object' ? error : undefined;
  const status =
    value && 'status' in value && typeof value.status === 'number' ? value.status : undefined;
  const message =
    error instanceof Error ? error.message.toLowerCase() : typeof error === 'string' ? error.toLowerCase() : '';
  if (
    status === 429 ||
    message.includes('429') ||
    message.includes('quota') ||
    message.includes('resource exhausted')
  ) {
    return 'quota';
  }
  if (
    status === 404 ||
    message.includes('404') ||
    message.includes('model not found') ||
    message.includes('not allowed') ||
    message.includes('not available')
  ) {
    return 'missing';
  }
  if (status === undefined || status >= 500 || message.includes('server')) return 'server';
  return null;
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new LiveSttError('Live STT overall deadline exceeded.', true)),
      ms,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function buildLiveSttConfig(handle?: string): LiveConnectConfig {
  return {
    responseModalities: [Modality.TEXT],
    inputAudioTranscription: {},
    sessionResumption: { ...(handle ? { handle } : {}) },
  };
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
  connect: (
    apiKey: string,
    model: LiveModel,
    handle: string | undefined,
    callbacks: LiveCallbacks,
  ) => Promise<Session>;
  timeoutMs?: number;
  deadlineMs?: number;
}

class LiveSttError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'LiveSttError';
  }
}

function sanitizeErrorMessage(message: string): string {
  return message
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted]')
    .replace(/([?&](?:key|access_token)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/wss?:\/\/[^\s]+/gi, '[WebSocket URL]');
}

function normalizeConnectError(error: unknown): LiveSttError {
  if (error instanceof LiveSttError) return error;
  const value = error && typeof error === 'object' ? error : undefined;
  const status =
    value && 'status' in value && typeof value.status === 'number' ? value.status : undefined;
  const message = sanitizeErrorMessage(
    error instanceof Error ? error.message : typeof error === 'string' ? error : '',
  );
  const retryable =
    status === undefined
      ? true
      : status === 408 || status === 429 || status >= 500;
  return new LiveSttError(
    message || (status ? `Live STT connection rejected (HTTP ${status}).` : 'Live STT connection failed.'),
    retryable,
  );
}

function retryDelay(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, RETRY_DELAY_MS);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      reject(abortError());
    };
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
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
  let resetVersion = 0;
  let pending: PendingTranscription | null = null;
  let connecting: Promise<number> | null = null;
  let cancelConnecting: (() => void) | null = null;
  let warmedConnectMs: number | undefined;
  const modelCooldown = new Map<LiveModel, number>();
  let activeCall = false;
  let backgroundAttempts = 0;
  let backgroundTimer: ReturnType<typeof setTimeout> | null = null;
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

  function scheduleBackgroundReconnect() {
    if (!activeCall || pending || backgroundAttempts >= 3 || backgroundTimer) return;
    const delay = 250 * 2 ** backgroundAttempts;
    backgroundTimer = setTimeout(async () => {
      backgroundTimer = null;
      if (!activeCall || pending) return;
      backgroundAttempts++;
      count('live_reconnect_bg');
      try {
        await connectSession(LIVE_MODELS[0]);
        backgroundAttempts = 0;
      } catch {
        scheduleBackgroundReconnect();
      }
    }, delay);
  }

  async function connectSessionOnce(model: LiveModel): Promise<number> {
    const startedAt = performance.now();
    const activeResetVersion = resetVersion;
    const apiKey = (await deps.getApiKey()).trim();
    if (activeResetVersion !== resetVersion) throw abortError();
    if (!apiKey) throw new LiveSttError('Gemini API key is missing.', false);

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
      let rejectTransport!: (error: LiveSttError) => void;
      const transportFailure = new Promise<never>((_, reject) => {
        rejectTransport = reject;
      });
      void transportFailure.catch(() => undefined);
      let candidate: Session | undefined;
      let timedOut = false;
      let cancelled = false;
      let rejectCancelled!: (error: Error) => void;
      const cancelledPromise = new Promise<never>((_, reject) => {
        rejectCancelled = reject;
      });
      void cancelledPromise.catch(() => undefined);
      const cancel = () => {
        if (cancelled) return;
        cancelled = true;
        rejectCancelled(abortError());
      };
      cancelConnecting = cancel;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timedOutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          const error = new LiveSttError('Live STT connection timed out. Check the VPN/network.', true);
          setupReject(error);
          reject(error);
        }, deps.timeoutMs ?? CONNECT_TIMEOUT_MS);
      });

      const callbacks: LiveCallbacks = {
        onmessage: (message: LiveServerMessage) => {
          if (version !== connectionVersion) return;
          if (message.setupComplete) setupResolve();
          const update = message.sessionResumptionUpdate;
          if (update?.resumable && update.newHandle) sessionHandle = update.newHandle;
          if (message.goAway) {
            reconnect = true;
            count('live_goaway');
            scheduleBackgroundReconnect();
          }

          const content = message.serverContent;
          if (!content) return;
          if (content.inputTranscription) {
            count('live_input_message');
            if (!pending) {
              count('live_late_message');
              return;
            }
          }
          if (!pending) return;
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
          const error = new LiveSttError(
            'Live WebSocket transport error. Check that the VPN is connected and allows WebSocket traffic.',
            true,
          );
          setupReject(error);
          rejectTransport(error);
          failPending(error.message);
        },
        onclose: (event) => {
          if (version !== connectionVersion) return;
          wasClosed = true;
          const reason = sanitizeErrorMessage(event.reason.trim());
          const detail = reason ? `: ${reason}` : '';
          const error = new LiveSttError(
            `Live WebSocket closed (code ${event.code}${detail}). Check the VPN/network and Gemini API access.`,
            event.code === 1006 || event.code >= 1011,
          );
          setupReject(error);
          rejectTransport(error);
          warmedConnectMs = undefined;
          if (candidate && connection?.session === candidate) connection = null;
          failPending(error.message);
          if (!pending) scheduleBackgroundReconnect();
        },
      };

      try {
        const connectPromise = deps.connect(apiKey, model, handle, callbacks).then((session) => {
          if (timedOut || cancelled) session.close();
          return session;
        });
        candidate = await Promise.race([
          connectPromise,
          timedOutPromise,
          transportFailure,
          cancelledPromise,
        ]);
        if (candidate.setupComplete) setupResolve();
        await Promise.race([setup, timedOutPromise, transportFailure, cancelledPromise]);
        if (wasClosed) throw new LiveSttError('Live STT connection closed before setup completed.', true);
        if (version !== connectionVersion) throw new Error('Live STT connection was replaced.');
        return { session: candidate };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        timedOut = true;
        connectionVersion++;
        try {
          candidate?.close();
        } catch {
          // The socket may already have closed.
        }
        throw normalizeConnectError(error);
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        if (cancelConnecting === cancel) cancelConnecting = null;
      }
    };

    disconnect();
    reconnect = false;
    try {
      connection = await open(sessionHandle);
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      if (!sessionHandle || (error instanceof LiveSttError && error.retryable)) throw error;
      sessionHandle = undefined;
      connection = await open();
    }
    return Math.round(performance.now() - startedAt);
  }

  function connectSession(model: LiveModel): Promise<number> {
    if (connection && !reconnect) return Promise.resolve(0);
    if (connecting) return connecting;
    let active: Promise<number>;
    active = connectSessionOnce(model).finally(() => {
      if (connecting === active) connecting = null;
    });
    connecting = active;
    return active;
  }

  async function prepare(): Promise<number> {
    activeCall = true;
    count('live_preconnect');
    const activeResetVersion = resetVersion;
    const elapsed = await connectSession(LIVE_MODELS[0]);
    if (activeResetVersion !== resetVersion) throw abortError();
    if (elapsed > 0) warmedConnectMs = elapsed;
    return elapsed;
  }

  async function transcribeOnce(
    pcm: Float32Array,
    sampleRate: number,
    model: LiveModel,
    signal?: AbortSignal,
  ): Promise<LiveSttResult> {
    if (signal?.aborted) throw abortError();
    if (pending) throw new Error('Live STT is already processing an utterance.');
    if (Date.now() < blockedUntil) throw new Error('Live STT is temporarily unavailable.');

    const audio = resamplePcm(pcm, sampleRate);
    if (!audio.length || !audio.some((value) => Math.abs(value) > 0.01)) {
      throw new Error('No speech audio was captured.');
    }

    let connectMs: number | undefined;
    let lastConnectError: unknown;
    for (let attempt = 0; attempt <= CONNECT_RETRIES; attempt++) {
      try {
        connectMs = await connectSession(model);
        break;
      } catch (error) {
        lastConnectError = error;
        if (signal?.aborted) throw abortError();
        if (!(error instanceof LiveSttError) || !error.retryable || attempt === CONNECT_RETRIES) {
          break;
        }
        await retryDelay(signal);
      }
    }
    if (connectMs === undefined) {
      consecutiveFailures++;
      if (consecutiveFailures >= BREAKER_FAILURES) {
        blockedUntil = Date.now() + BREAKER_MS;
        consecutiveFailures = 0;
      }
      throw normalizeConnectError(lastConnectError);
    }
    if (connectMs === 0 && warmedConnectMs !== undefined) {
      connectMs = warmedConnectMs;
    }
    warmedConnectMs = undefined;
    if (signal?.aborted) throw abortError();
    if (!connection) {
      disconnect();
      throw new Error('Live STT connection is not open.');
    }

    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw abortError();
      const activeSession = connection?.session;
      if (!activeSession) throw new LiveSttError('Live STT connection is not open.', true);
      const sentAt = performance.now();
      let request!: PendingTranscription;
      const result = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          clearPending(request);
          sessionHandle = undefined;
          reconnect = true;
          disconnect();
          reject(new LiveSttError('Live STT transcription timed out.', true));
        }, deps.timeoutMs ?? Math.max(8_000, 6_000 + (audio.length / SAMPLE_RATE) * 1_000));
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
          activeSession.sendRealtimeInput({
            audio: { data: toBase64Pcm(chunk), mimeType: 'audio/pcm;rate=16000' },
          });
        }
        activeSession.sendRealtimeInput({ audioStreamEnd: true });
        const text = await result;
        consecutiveFailures = 0;
        return {
          text,
          connectMs,
          firstInterimMs: request.firstInterimMs,
          finalMs: Math.round(performance.now() - sentAt),
          model,
        };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        const failure = normalizeConnectError(error);
        sessionHandle = undefined;
        reconnect = true;
        disconnect();
        if (failure.retryable && attempt < CONNECT_RETRIES) {
          await retryDelay(signal);
          if (signal?.aborted) throw abortError();
          connectMs += await connectSession(model);
          continue;
        }
        consecutiveFailures++;
        if (consecutiveFailures >= BREAKER_FAILURES) {
          blockedUntil = Date.now() + BREAKER_MS;
          consecutiveFailures = 0;
        }
        throw failure;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        if (pending === request) clearPending(request);
      }
    }
  }

  async function transcribe(
    pcm: Float32Array,
    sampleRate: number,
    signal?: AbortSignal,
  ): Promise<LiveSttResult> {
    count('live_turn');
    const startedAt = performance.now();
    let lastError: unknown;
    for (const model of LIVE_MODELS) {
      if (Date.now() < (modelCooldown.get(model) ?? 0)) continue;
      try {
        const remaining = (deps.deadlineMs ?? OVERALL_DEADLINE_MS) - (performance.now() - startedAt);
        if (remaining <= 0) throw new LiveSttError('Live STT overall deadline exceeded.', true);
        const result = await withDeadline(transcribeOnce(pcm, sampleRate, model, signal), remaining);
        return result;
      } catch (error) {
        lastError = error;
        if (signal?.aborted) throw abortError();
        const kind = modelErrorKind(error);
        if (kind) {
          modelCooldown.set(model, Date.now() + MODEL_COOLDOWN_MS[kind]);
          count('live_model_switch');
          continue;
        }
        count('live_fail');
        throw error;
      }
    }
    count('live_fail');
    throw normalizeConnectError(lastError);
  }

  return {
    prepare,
    warmup: prepare,
    transcribe,
    reset() {
      const hadPending = Boolean(pending);
      if (pending) {
        const request = pending;
        clearPending(request);
        request.reject(abortError());
      }
      cancelConnecting?.();
      cancelConnecting = null;
      connecting = null;
      resetVersion++;
      if (hadPending) count('live_abort_reconnect');
      activeCall = false;
      if (backgroundTimer) clearTimeout(backgroundTimer);
      backgroundTimer = null;
      backgroundAttempts = 0;
      disconnect();
      sessionHandle = undefined;
      reconnect = false;
      warmedConnectMs = undefined;
      consecutiveFailures = 0;
      blockedUntil = 0;
    },
  };
}

export const liveStt = createLiveStt({
  getApiKey,
  connect: async (apiKey, model, handle, callbacks) => {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
    return ai.live.connect({
      model,
      config: buildLiveSttConfig(handle),
      callbacks,
    });
  },
});

export const resetLiveStt = () => liveStt.reset();
