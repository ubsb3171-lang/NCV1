import { GoogleGenAI, Modality, ThinkingLevel } from '@google/genai';
import type {
  LiveCallbacks,
  LiveConnectConfig,
  LiveServerContent,
  LiveServerMessage,
  Session,
} from '@google/genai';
import { getApiKey } from '$lib/features/chat/services/geminiService';
import { count } from './callMetrics';
import { classifyGeminiError } from './geminiError';

/**
 * Live transcription models in the order they are tried. The first one that is not cooling down
 * is used; a model Google rejects (quota, not found, policy) is parked and the next one takes over.
 * To change the primary model, only this list needs to change.
 *
 * Order = quality of the transcription:
 *  1-2. Dedicated speech-to-text models (text out, interim + final transcripts).
 *  3-6. Conversational Live models. They hear the audio and also try to answer it, so Nova uses only
 *       their input transcription and closes the socket after every turn (see isConversationalModel).
 *       Newest first; the extended-thinking variant adds reasoning latency without hearing better,
 *       so it sits after the plain 3.8 model. No public speech-recognition benchmark exists for
 *       them, so this part of the order follows release date and Google's positioning, not a WER.
 * Whether a model is free on the user's key is decided by Google at connect time: a refused model is
 * parked by the cooldown logic and the next one takes over.
 */
export const LIVE_MODELS: readonly string[] = [
  'gemini-transcribe-live-1',
  'gemini-3.5-transcribe-live',
  'gemini-4-live',
  'gemini-3.8-live',
  'gemini-3.8-live-extended-thinking',
  'gemini-3.1-flash-live-preview',
];
const SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 1_600;
const STREAM_CHUNK_SAMPLES = 1_024;
const CONNECT_TIMEOUT_MS = 12_000;
const CONNECT_RETRIES = 1;
const RETRY_DELAY_MS = 500;
const BREAKER_FAILURES = 2;
const BREAKER_MS = 60_000;
/** One transcribe() call gives up after this + 0.5 s per second of audio (capped), whatever the retries. */
const TOTAL_BASE_MS = 15_000;
const TOTAL_MAX_MS = 45_000;
/** Per-attempt wait for the final transcript: max(8 s, 5 s + 0.5 s per second of audio). */
const WAIT_MIN_MS = 8_000;
const WAIT_BASE_MS = 5_000;
/** A retry needs at least this much of the deadline left, otherwise fail now and let the fallback run. */
const MIN_RETRY_MS = 2_500;
/** A new socket is not opened sooner than this after the previous one was closed (avoids 409 / slot races). */
const REOPEN_GAP_MS = 250;
const COOLDOWN_MS = {
  quota: 60_000,
  rejected: 60_000,
  server: 30_000,
  model_missing: 600_000,
} as const;
/** Two transcription failures in a row on one model park it like a server error. */
const MODEL_STRIKES = 2;
/** Idle reconnect: at most this many background attempts until the next real turn succeeds. */
const BACKGROUND_DELAYS_MS = [250, 2_000, 8_000] as const;
/** Conversational models: after the last input fragment, wait this long for more before settling. */
const CONVERSATIONAL_QUIET_MS = 800;
/** Conversational models: once the model starts answering, wait this long for trailing input fragments. */
const CONVERSATIONAL_GRACE_MS = 200;

export interface LiveSttResult {
  text: string;
  model: string;
  connectMs: number;
  firstInterimMs?: number;
  finalMs: number;
}

export interface LiveSttStreamOptions {
  sampleRate?: number;
  signal?: AbortSignal;
  onInterim?: (text: string) => void;
}

export interface LiveSttStream {
  push(pcm: Float32Array): void;
  finish(signal?: AbortSignal): Promise<LiveSttResult>;
  abort(): void;
}

/**
 * A conversational Live model (audio in, audio out) has "live" in its id and is not a transcribe model.
 * Anything else, including every dedicated "...transcribe-live..." id, keeps the dedicated behaviour.
 */
export function isConversationalModel(model: string): boolean {
  return /(^|-)live(-|$)/i.test(model) && !/transcribe/i.test(model);
}

const CONVERSATIONAL_INSTRUCTION =
  'You are a silent speech-to-text relay. Never answer, comment on or react to what the user says. ' +
  'Do not speak.';

export function buildLiveSttConfig(handle?: string, model?: string): LiveConnectConfig {
  if (model && isConversationalModel(model)) {
    // Audio is the only response modality native-audio models support; the reply is ignored and cut
    // off when the turn is settled. Turn boundaries come from Nova's own VAD (activityStart/End), so
    // a pause in the middle of a sentence cannot make the server answer a half utterance.
    // No session resumption or compression: every turn is a fresh short session.
    return {
      responseModalities: [Modality.AUDIO],
      inputAudioTranscription: {},
      realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
      systemInstruction: CONVERSATIONAL_INSTRUCTION,
      ...(/extended-thinking/i.test(model)
        ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
        : {}),
    };
  }
  return {
    responseModalities: [Modality.TEXT],
    inputAudioTranscription: {},
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: { ...(handle ? { handle } : {}) },
  };
}

interface LiveSttConnection {
  session: Session;
  model: string;
}

interface PendingTranscription {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  transcript: string;
  timer: ReturnType<typeof setTimeout>;
  firstInterimMs?: number;
  sentAt: number;
  onInterim?: (text: string) => void;
  /** Conversational models only: activityEnd was sent, so the model's answer means the input is complete. */
  ended?: boolean;
  settle?: ReturnType<typeof setTimeout>;
}

interface LiveSttDependencies {
  getApiKey: () => Promise<string>;
  connect: (
    apiKey: string,
    handle: string | undefined,
    callbacks: LiveCallbacks,
    model: string,
  ) => Promise<Session>;
  /** Overrides both the connect timeout and the transcription wait (tests). */
  timeoutMs?: number;
  /** Overrides the total time budget of one transcribe() call (tests). */
  deadlineMs?: number;
  /** Models in priority order (tests). */
  models?: readonly string[];
}

/**
 * quota / model_missing / rejected / server: the model itself was refused, so the next model is tried at once.
 * network: transport trouble (VPN, timeout, dropped socket). auth: key or region problem, nothing to rotate.
 */
type LiveFailureKind = 'quota' | 'model_missing' | 'rejected' | 'server' | 'network' | 'auth';
type SwitchableKind = keyof typeof COOLDOWN_MS;

function isSwitchable(kind: LiveFailureKind): kind is SwitchableKind {
  return kind in COOLDOWN_MS;
}

class LiveSttError extends Error {
  model?: string;
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly kind: LiveFailureKind = 'network',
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
  const classified = classifyGeminiError(error).kind;
  const kind: LiveFailureKind =
    classified === 'quota'
      ? 'quota'
      : classified === 'model_missing'
        ? 'model_missing'
        : classified === 'server'
          ? 'server'
          : classified === 'bad_request'
            ? 'rejected'
            : classified === 'auth' || classified === 'unsupported_location'
              ? 'auth'
              : 'network';
  return new LiveSttError(
    message ||
      (status ? `Live STT connection rejected (HTTP ${status}).` : 'Live STT connection failed.'),
    kind === 'network',
    kind,
  );
}

/** Why the socket closed. Before setup completed a close usually means the model was refused. */
function classifyClose(code: number, reason: string, beforeSetup: boolean): LiveFailureKind {
  if (!beforeSetup) return 'network';
  if (
    /quota|resource.?exhausted|rate.?limit|exceeded|too many requests|\b429\b|billing/i.test(reason)
  ) {
    return 'quota';
  }
  if (
    /not found|does not exist|unknown model|invalid model|not supported for|permission|not allowed|not enabled|requires billing|\b40[34]\b/i.test(
      reason,
    )
  ) {
    return 'model_missing';
  }
  if (code === 1006) return 'network';
  if (code >= 1011) return 'server';
  if (code === 1002 || code === 1003 || code === 1007 || code === 1008) return 'rejected';
  return 'network';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  if (
    !Number.isFinite(inputRate) ||
    inputRate <= 0 ||
    !Number.isFinite(outputRate) ||
    outputRate <= 0
  ) {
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
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(''));
}

function abortError(): Error {
  return Object.assign(new Error('The Live STT request was cancelled.'), { name: 'AbortError' });
}

export function createLiveStt(deps: LiveSttDependencies) {
  const models = deps.models ?? LIVE_MODELS;
  let connection: LiveSttConnection | null = null;
  let sessionHandle: string | undefined;
  /** The model that issued `sessionHandle`; a handle is only valid for the same model. */
  let handleModel: string | undefined;
  let reconnect = false;
  let connectionVersion = 0;
  let pending: PendingTranscription | null = null;
  let consecutiveFailures = 0;
  let blockedUntil = 0;
  let inflight: Promise<number> | null = null;
  let lastDisconnectAt = 0;
  let callActive = false;
  let backgroundAttempts = 0;
  /** Bumped by reset() so a connect that was still starting when the call ended never opens a socket. */
  let epoch = 0;
  let backgroundTimer: ReturnType<typeof setTimeout> | null = null;
  const modelBlockedUntil = new Map<string, number>();
  const modelStrikes = new Map<string, number>();

  function clearPending(request: PendingTranscription) {
    clearTimeout(request.timer);
    if (request.settle) clearTimeout(request.settle);
    pending = null;
  }

  function armSettle(request: PendingTranscription, ms: number) {
    if (request.settle) clearTimeout(request.settle);
    request.settle = setTimeout(() => settleConversational(request), ms);
  }

  /** The conversational model has said all it will about the input: take the text and cut its answer off. */
  function settleConversational(request: PendingTranscription) {
    if (pending !== request) return;
    const text = request.transcript.trim();
    clearPending(request);
    sessionHandle = undefined;
    reconnect = true;
    disconnect();
    count('live_conversational_turn');
    request.resolve(text);
  }

  function handleConversationalMessage(request: PendingTranscription, content: LiveServerContent) {
    const piece = content.inputTranscription?.text;
    if (piece) {
      // Input transcription of these models arrives in fragments that are appended.
      request.transcript += piece;
      if (request.ended) armSettle(request, CONVERSATIONAL_QUIET_MS);
    }
    const answering =
      content.modelTurn ||
      content.outputTranscription ||
      content.generationComplete ||
      content.turnComplete;
    if (request.ended && answering) armSettle(request, CONVERSATIONAL_GRACE_MS);
  }

  /** Conversational models need explicit turn boundaries; dedicated ones finish on audioStreamEnd. */
  function signalStart(session: Session, model: string) {
    if (isConversationalModel(model)) session.sendRealtimeInput({ activityStart: {} });
  }

  function signalEnd(session: Session, model: string, request: PendingTranscription | null) {
    if (isConversationalModel(model)) {
      if (request) request.ended = true;
      session.sendRealtimeInput({ activityEnd: {} });
    } else {
      session.sendRealtimeInput({ audioStreamEnd: true });
    }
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
    lastDisconnectAt = performance.now();
    try {
      active.session.close();
    } catch {
      // The socket may already have closed.
    }
  }

  function blockModel(model: string, kind: SwitchableKind) {
    modelBlockedUntil.set(model, Date.now() + COOLDOWN_MS[kind]);
  }

  /** Available models in priority order. `exclude` is a preference for this call, not a block. */
  function candidateModels(exclude: ReadonlySet<string>): string[] {
    const now = Date.now();
    const available = models.filter((model) => (modelBlockedUntil.get(model) ?? 0) <= now);
    const preferred = available.filter((model) => !exclude.has(model));
    return preferred.length ? preferred : available;
  }

  function handleFor(model: string): string | undefined {
    return handleModel === model ? sessionHandle : undefined;
  }

  function scheduleBackgroundReconnect() {
    if (!callActive || pending || inflight || backgroundTimer) return;
    if (backgroundAttempts >= BACKGROUND_DELAYS_MS.length) return;
    const delay = BACKGROUND_DELAYS_MS[backgroundAttempts++];
    backgroundTimer = setTimeout(() => {
      backgroundTimer = null;
      if (!callActive || pending || inflight || (connection && !reconnect)) return;
      count('live_reconnect_bg');
      connectSession(new Set(), CONNECT_TIMEOUT_MS).catch(() => scheduleBackgroundReconnect());
    }, delay);
  }

  async function open(
    model: string,
    key: string,
    handle: string | undefined,
    timeoutMs: number,
  ): Promise<LiveSttConnection> {
    const version = ++connectionVersion;
    let setupResolve!: () => void;
    let setupReject!: (error: Error) => void;
    let wasClosed = false;
    let setupDone = false;
    const setup = new Promise<void>((resolve, reject) => {
      setupResolve = () => {
        setupDone = true;
        resolve();
      };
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
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const timedOutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        const error = new LiveSttError(
          'Live STT connection timed out. Check the VPN/network.',
          true,
        );
        setupReject(error);
        reject(error);
      }, timeoutMs);
    });

    const callbacks: LiveCallbacks = {
      onmessage: (message: LiveServerMessage) => {
        if (version !== connectionVersion) return;
        if (message.setupComplete) setupResolve();
        const update = message.sessionResumptionUpdate;
        if (update?.resumable && update.newHandle) {
          sessionHandle = update.newHandle;
          handleModel = model;
        }
        if (message.goAway) {
          reconnect = true;
          count('live_goaway');
          scheduleBackgroundReconnect();
        }

        const content = message.serverContent;
        if (!content) return;
        if (content.inputTranscription) count('live_input_message');
        if (!pending) {
          // A transcript with nobody waiting: either a late part of a split final or a stale one.
          if (content.inputTranscription) count('live_late_message');
          return;
        }
        if (content.interimInputTranscription?.text) {
          if (pending.firstInterimMs === undefined) {
            pending.firstInterimMs = Math.max(0, Math.round(performance.now() - pending.sentAt));
          }
          pending.onInterim?.(content.interimInputTranscription.text);
        }
        if (isConversationalModel(model)) {
          handleConversationalMessage(pending, content);
          return;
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
        const idle = !pending;
        failPending(error.message);
        if (idle) scheduleBackgroundReconnect();
      },
      onclose: (event) => {
        if (version !== connectionVersion) return;
        wasClosed = true;
        const reason = sanitizeErrorMessage(event.reason.trim());
        const detail = reason ? `: ${reason}` : '';
        const kind = classifyClose(event.code, reason, !setupDone);
        const error = new LiveSttError(
          `Live WebSocket closed (code ${event.code}${detail}). Check the VPN/network and Gemini API access.`,
          kind === 'network' && (event.code === 1006 || event.code >= 1011),
          kind,
        );
        setupReject(error);
        rejectTransport(error);
        if (candidate && connection?.session === candidate) connection = null;
        const idle = !pending;
        failPending(error.message);
        if (idle) scheduleBackgroundReconnect();
      },
    };

    try {
      const connectPromise = deps.connect(key, handle, callbacks, model).then((session) => {
        if (timedOut) session.close();
        return session;
      });
      candidate = await Promise.race([connectPromise, timedOutPromise, transportFailure]);
      if (candidate.setupComplete) setupResolve();
      await Promise.race([setup, timedOutPromise, transportFailure]);
      if (wasClosed)
        throw new LiveSttError('Live STT connection closed before setup completed.', true);
      if (version !== connectionVersion) throw new Error('Live STT connection was replaced.');
      return { session: candidate, model };
    } catch (error) {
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
    }
  }

  async function connectModel(
    model: string,
    key: string,
    timeoutMs: number,
  ): Promise<LiveSttConnection> {
    const handle = handleFor(model);
    try {
      return await open(model, key, handle, timeoutMs);
    } catch (error) {
      // A network problem is retried by the caller. Anything else with a stored handle may mean the
      // handle is stale, so try once without it before judging the model.
      if (!handle || (error instanceof LiveSttError && error.kind === 'network')) throw error;
      sessionHandle = undefined;
      handleModel = undefined;
      return await open(model, key, undefined, timeoutMs);
    }
  }

  async function doConnect(exclude: ReadonlySet<string>, timeoutMs: number): Promise<number> {
    const startedAt = performance.now();
    const startedEpoch = epoch;
    const key = (await deps.getApiKey()).trim();
    if (!key) throw new LiveSttError('Gemini API key is missing.', false, 'auth');

    const wait = REOPEN_GAP_MS - (performance.now() - lastDisconnectAt);
    if (wait > 0 && lastDisconnectAt > 0) await sleep(wait);
    if (startedEpoch !== epoch) throw new LiveSttError('Live STT was reset.', false);
    disconnect();
    reconnect = false;

    const candidates = candidateModels(exclude);
    if (!candidates.length) {
      throw new LiveSttError(
        'Every Live STT model is cooling down after an error.',
        false,
        'rejected',
      );
    }
    let lastError: LiveSttError | undefined;
    for (const model of candidates) {
      try {
        connection = await connectModel(model, key, timeoutMs);
        return Math.round(performance.now() - startedAt);
      } catch (error) {
        const failure = normalizeConnectError(error);
        failure.model = model;
        lastError = failure;
        if (!isSwitchable(failure.kind)) throw failure;
        blockModel(model, failure.kind);
        count('live_model_switch');
      }
    }
    throw lastError ?? new LiveSttError('No Live STT model is available.', false, 'rejected');
  }

  /** Opens (or reuses) the socket. Concurrent callers share one attempt so a warm-up is never torn down. */
  function connectSession(exclude: ReadonlySet<string>, timeoutMs: number): Promise<number> {
    if (inflight) {
      const joinedAt = performance.now();
      return inflight.then(() => Math.round(performance.now() - joinedAt));
    }
    if (connection && !reconnect) return Promise.resolve(0);
    const run: Promise<number> = doConnect(exclude, timeoutMs).finally(() => {
      if (inflight === run) inflight = null;
    });
    inflight = run;
    return run;
  }

  async function sendAndWait(
    audio: Float32Array,
    signal: AbortSignal | undefined,
    waitMs: number,
  ): Promise<{ text: string; model: string; firstInterimMs?: number; finalMs: number }> {
    if (signal?.aborted) throw abortError();
    const active = connection;
    if (!active) throw new LiveSttError('Live STT connection is not open.', true);
    const sentAt = performance.now();
    let request!: PendingTranscription;
    const result = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        clearPending(request);
        sessionHandle = undefined;
        reconnect = true;
        disconnect();
        reject(new LiveSttError('Live STT transcription timed out.', true));
      }, waitMs);
      request = { resolve, reject, transcript: '', timer, sentAt };
      pending = request;
    });
    const onAbort = () => {
      if (pending !== request) return;
      clearPending(request);
      sessionHandle = undefined;
      reconnect = true;
      count('live_abort_reconnect');
      disconnect();
      request.reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      count('live_turn');
      signalStart(active.session, active.model);
      for (let offset = 0; offset < audio.length; offset += CHUNK_SAMPLES) {
        if (signal?.aborted) throw abortError();
        const chunk = audio.subarray(offset, Math.min(offset + CHUNK_SAMPLES, audio.length));
        active.session.sendRealtimeInput({
          audio: { data: toBase64Pcm(chunk), mimeType: 'audio/pcm;rate=16000' },
        });
      }
      signalEnd(active.session, active.model, request);
      const text = await result;
      return {
        text,
        model: active.model,
        firstInterimMs: request.firstInterimMs,
        finalMs: Math.round(performance.now() - sentAt),
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      const failure = normalizeConnectError(error);
      failure.model = active.model;
      sessionHandle = undefined;
      reconnect = true;
      disconnect();
      throw failure;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (pending === request) clearPending(request);
    }
  }

  function recordTranscriptionFailure(model: string | undefined) {
    if (!model) return;
    const strikes = (modelStrikes.get(model) ?? 0) + 1;
    if (strikes >= MODEL_STRIKES) {
      modelStrikes.delete(model);
      blockModel(model, 'server');
      count('live_model_switch');
    } else {
      modelStrikes.set(model, strikes);
    }
  }

  function joinFloat32(chunks: readonly Float32Array[]): Float32Array {
    const total = chunks.reduce((sum, part) => sum + part.length, 0);
    const out = new Float32Array(total);
    let offset = 0;
    for (const part of chunks) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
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

    callActive = true;
    const audioSeconds = audio.length / SAMPLE_RATE;
    const deadline =
      performance.now() +
      (deps.deadlineMs ?? Math.min(TOTAL_BASE_MS + audioSeconds * 500, TOTAL_MAX_MS));
    const remaining = () => deadline - performance.now();
    const excluded = new Set<string>();
    let connectMs = 0;

    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw abortError();
      try {
        if (remaining() <= 0) throw new LiveSttError('Live STT took too long.', false);
        connectMs += await connectSession(
          excluded,
          deps.timeoutMs ?? Math.max(1_000, Math.min(CONNECT_TIMEOUT_MS, remaining())),
        );
        if (signal?.aborted) throw abortError();
        const waitMs =
          deps.timeoutMs ??
          Math.max(
            1_000,
            Math.min(remaining(), Math.max(WAIT_MIN_MS, WAIT_BASE_MS + audioSeconds * 500)),
          );
        const result = await sendAndWait(audio, signal, waitMs);
        consecutiveFailures = 0;
        backgroundAttempts = 0;
        modelStrikes.delete(result.model);
        if (reconnect) scheduleBackgroundReconnect();
        return { ...result, connectMs };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        if (signal?.aborted) throw abortError();
        const failure = normalizeConnectError(error);
        if (failure.model && failure.kind === 'network') {
          excluded.add(failure.model);
          recordTranscriptionFailure(failure.model);
        }
        if (!failure.retryable || attempt >= CONNECT_RETRIES || remaining() < MIN_RETRY_MS) {
          consecutiveFailures++;
          count('live_fail');
          if (consecutiveFailures >= BREAKER_FAILURES) {
            blockedUntil = Date.now() + BREAKER_MS;
            consecutiveFailures = 0;
          }
          throw failure;
        }
        await retryDelay(signal);
      }
    }
  }

  function beginStream(options: LiveSttStreamOptions = {}): LiveSttStream {
    const inputRate = options.sampleRate ?? SAMPLE_RATE;
    const streamEpoch = epoch;
    let streamAborted = Boolean(options.signal?.aborted);
    let streamFinished = false;
    let audioSent = false;
    let activityStarted = false;
    let turnCounted = false;
    let streamError: LiveSttError | null = null;
    let connectMs = 0;
    let firstInterimMs: number | undefined;
    let firstAudioSentAt: number | undefined;
    let queued = new Float32Array(0);
    const recordedChunks: Float32Array[] = [];
    let sessionReady: Session | null = null;
    let activeModel = '';
    let resolveFinal!: (text: string) => void;
    let rejectFinal!: (error: Error) => void;
    let streamRequest: PendingTranscription | null = null;

    const finalPromise = new Promise<string>((resolve, reject) => {
      resolveFinal = resolve;
      rejectFinal = reject;
    });
    void finalPromise.catch(() => undefined);

    const failStream = (error: Error) => {
      if (streamError) return;
      const normalized =
        error instanceof Error && error.name === 'AbortError'
          ? (error as LiveSttError)
          : normalizeConnectError(error);
      if (!normalized.model && activeModel) normalized.model = activeModel;
      streamError = normalized;
      if (streamRequest && pending === streamRequest) {
        clearPending(streamRequest);
      }
      rejectFinal(normalized);
    };

    const onExternalAbort = () => abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const connectReady = (async () => {
      if (streamAborted || streamEpoch !== epoch) throw abortError();
      if (Date.now() < blockedUntil) {
        throw new LiveSttError('Live STT is temporarily unavailable.', false);
      }
      callActive = true;
      connectMs += await connectSession(new Set(), deps.timeoutMs ?? CONNECT_TIMEOUT_MS);
      if (streamAborted || streamEpoch !== epoch) throw abortError();
      const active = connection;
      if (!active) throw new LiveSttError('Live STT connection is not open.', true);
      if (pending) throw new LiveSttError('Live STT is already processing an utterance.', true);

      const startedAt = performance.now();
      firstAudioSentAt = startedAt;
      activeModel = active.model;
      const timer = setTimeout(
        () => {
          if (!streamRequest || pending !== streamRequest) return;
          clearPending(streamRequest);
          sessionHandle = undefined;
          reconnect = true;
          disconnect();
          failStream(new LiveSttError('Live STT transcription timed out.', true));
        },
        (deps.timeoutMs ?? WAIT_MIN_MS) + 30_000,
      );
      streamRequest = {
        resolve: (text) => resolveFinal(text),
        reject: (err) => failStream(err),
        transcript: '',
        timer,
        sentAt: startedAt,
        onInterim: (text) => {
          if (firstInterimMs === undefined && firstAudioSentAt !== undefined) {
            firstInterimMs = Math.max(0, Math.round(performance.now() - firstAudioSentAt));
          }
          options.onInterim?.(text);
        },
      };
      pending = streamRequest;
      sessionReady = active.session;
      flushQueuedChunks(false);
    })().catch((err) => {
      failStream(err);
      return undefined;
    });

    function flushQueuedChunks(drainTail: boolean) {
      if (!sessionReady || streamAborted || streamError) return;
      if (!activityStarted && queued.length > 0) {
        activityStarted = true;
        signalStart(sessionReady, activeModel);
      }
      let offset = 0;
      while (queued.length - offset >= STREAM_CHUNK_SAMPLES) {
        if (!turnCounted) {
          turnCounted = true;
          count('live_turn');
        }
        const chunk = queued.subarray(offset, offset + STREAM_CHUNK_SAMPLES);
        sessionReady.sendRealtimeInput({
          audio: { data: toBase64Pcm(chunk), mimeType: 'audio/pcm;rate=16000' },
        });
        audioSent = true;
        offset += STREAM_CHUNK_SAMPLES;
      }
      if (offset > 0) {
        queued = queued.slice(offset);
      }
      if (drainTail && queued.length > 0) {
        if (!turnCounted) {
          turnCounted = true;
          count('live_turn');
        }
        sessionReady.sendRealtimeInput({
          audio: { data: toBase64Pcm(queued), mimeType: 'audio/pcm;rate=16000' },
        });
        audioSent = true;
        queued = new Float32Array(0);
      }
    }

    function push(pcm: Float32Array): void {
      if (streamAborted || streamFinished || streamError || pcm.length === 0) return;
      const resampled = resamplePcm(pcm, inputRate);
      if (!resampled.length) return;
      recordedChunks.push(resampled);
      const next = new Float32Array(queued.length + resampled.length);
      next.set(queued, 0);
      next.set(resampled, queued.length);
      queued = next;
      flushQueuedChunks(false);
    }

    async function finish(signal?: AbortSignal): Promise<LiveSttResult> {
      if (streamAborted || signal?.aborted) {
        abort();
        throw abortError();
      }
      streamFinished = true;
      const onFinishAbort = () => abort();
      signal?.addEventListener('abort', onFinishAbort, { once: true });
      const excluded = new Set<string>();
      const totalSamples = recordedChunks.reduce((sum, part) => sum + part.length, 0);
      const audioSeconds = totalSamples / SAMPLE_RATE;
      const deadline =
        performance.now() +
        (deps.deadlineMs ?? Math.min(TOTAL_BASE_MS + audioSeconds * 500, TOTAL_MAX_MS));
      const remaining = () => deadline - performance.now();

      try {
        await connectReady;
        if (streamAborted || signal?.aborted) throw abortError();
        if (streamError) throw streamError;
        if (!sessionReady) throw new LiveSttError('Live STT connection is not open.', true);

        const waitMs =
          deps.timeoutMs ??
          Math.max(
            1_000,
            Math.min(remaining(), Math.max(WAIT_MIN_MS, WAIT_BASE_MS + audioSeconds * 500)),
          );
        if (streamRequest) {
          clearTimeout(streamRequest.timer);
          streamRequest.timer = setTimeout(() => {
            if (streamRequest && pending === streamRequest) clearPending(streamRequest);
            sessionHandle = undefined;
            reconnect = true;
            disconnect();
            failStream(new LiveSttError('Live STT transcription timed out.', true));
          }, waitMs);
        }
        flushQueuedChunks(true);
        if (!audioSent) {
          throw new LiveSttError('No speech audio was captured.', false);
        }
        signalEnd(sessionReady, activeModel, streamRequest);
        const text = await finalPromise;
        consecutiveFailures = 0;
        backgroundAttempts = 0;
        modelStrikes.delete(activeModel);
        if (reconnect) scheduleBackgroundReconnect();
        return {
          text,
          model: activeModel,
          connectMs,
          firstInterimMs: firstInterimMs ?? streamRequest?.firstInterimMs,
          finalMs: Math.round(performance.now() - (firstAudioSentAt ?? performance.now())),
        };
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error;
        if (signal?.aborted) throw abortError();
        const failure = normalizeConnectError(error);
        if (!failure.model && activeModel) failure.model = activeModel;
        sessionHandle = undefined;
        reconnect = true;
        disconnect();
        if (failure.model && failure.kind === 'network') {
          excluded.add(failure.model);
          recordTranscriptionFailure(failure.model);
        }
        // Retry once with the buffered audio on another model if this was a retryable failure.
        const fullAudio = joinFloat32(recordedChunks);
        if (
          failure.retryable &&
          remaining() >= MIN_RETRY_MS &&
          fullAudio.length > 0 &&
          fullAudio.some((value) => Math.abs(value) > 0.01)
        ) {
          await retryDelay(signal);
          if (signal?.aborted) throw abortError();
          try {
            connectMs += await connectSession(
              excluded,
              deps.timeoutMs ?? Math.max(1_000, Math.min(CONNECT_TIMEOUT_MS, remaining())),
            );
            if (signal?.aborted) throw abortError();
            const retryWaitMs =
              deps.timeoutMs ??
              Math.max(
                1_000,
                Math.min(remaining(), Math.max(WAIT_MIN_MS, WAIT_BASE_MS + audioSeconds * 500)),
              );
            const retried = await sendAndWait(fullAudio, signal, retryWaitMs);
            consecutiveFailures = 0;
            backgroundAttempts = 0;
            modelStrikes.delete(retried.model);
            if (reconnect) scheduleBackgroundReconnect();
            return { ...retried, connectMs };
          } catch (retryError) {
            if (retryError instanceof Error && retryError.name === 'AbortError') throw retryError;
            const retryFailure = normalizeConnectError(retryError);
            if (retryFailure.model && retryFailure.kind === 'network') {
              recordTranscriptionFailure(retryFailure.model);
            }
            consecutiveFailures++;
            count('live_fail');
            if (consecutiveFailures >= BREAKER_FAILURES) {
              blockedUntil = Date.now() + BREAKER_MS;
              consecutiveFailures = 0;
            }
            throw retryFailure;
          }
        }
        consecutiveFailures++;
        count('live_fail');
        if (consecutiveFailures >= BREAKER_FAILURES) {
          blockedUntil = Date.now() + BREAKER_MS;
          consecutiveFailures = 0;
        }
        throw failure;
      } finally {
        options.signal?.removeEventListener('abort', onExternalAbort);
        signal?.removeEventListener('abort', onFinishAbort);
        if (streamRequest && pending === streamRequest) clearPending(streamRequest);
      }
    }

    function abort(): void {
      if (streamAborted) return;
      streamAborted = true;
      options.signal?.removeEventListener('abort', onExternalAbort);
      queued = new Float32Array(0);
      if (streamRequest && pending === streamRequest) {
        clearPending(streamRequest);
      }
      if (audioSent) {
        // Discard any partial audio already streamed into the server's input buffer.
        reconnect = true;
        count('live_abort_reconnect');
        disconnect();
      }
      failStream(abortError());
    }

    return { push, finish, abort };
  }

  /** Opens the socket before the first utterance. Never throws and never trips the breaker. */
  async function warmup(): Promise<void> {
    callActive = true;
    if (pending || Date.now() < blockedUntil) return;
    if (connection && !reconnect) return;
    count('live_preconnect');
    try {
      await connectSession(new Set(), deps.timeoutMs ?? CONNECT_TIMEOUT_MS);
    } catch {
      // The first real turn connects again and reports the error if it persists.
    }
  }

  return {
    transcribe,
    beginStream,
    warmup,
    reset() {
      epoch++;
      callActive = false;
      backgroundAttempts = 0;
      if (backgroundTimer) {
        clearTimeout(backgroundTimer);
        backgroundTimer = null;
      }
      inflight = null;
      if (pending) {
        const request = pending;
        clearPending(request);
        request.reject(abortError());
      }
      disconnect();
      sessionHandle = undefined;
      handleModel = undefined;
      reconnect = false;
      consecutiveFailures = 0;
      blockedUntil = 0;
      modelStrikes.clear();
      // Model cooldowns are kept on purpose: a model Google rejected a moment ago is not re-probed by the next call.
    },
  };
}

export const liveStt = createLiveStt({
  getApiKey,
  connect: async (apiKey, handle, callbacks, model) => {
    const ai = new GoogleGenAI({ apiKey, httpOptions: { apiVersion: 'v1beta' } });
    return ai.live.connect({
      model,
      config: buildLiveSttConfig(handle, model),
      callbacks,
    });
  },
});

export const resetLiveStt = () => liveStt.reset();
export const warmupLiveStt = () => liveStt.warmup();

// Closing the window must not leave a socket open for Google to time out (a lingering slot can refuse the next call).
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => liveStt.reset());
}
