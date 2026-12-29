import {
  createModelCooldown,
  cooldownUntilForError,
} from '$lib/features/chat/services/modelCooldown';
import type { LiveSttStream } from './liveStt';
import { count } from './callMetrics';
import { liveStt } from './liveStt';
import { transcribePcm } from './sttService';
import { transcribeCloudOnly } from './speechToText';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';

export type SttProvider = 'live' | 'cloud' | 'local';
export type SttMode = SttProvider;

/** Live gets 6 s after endpointing to deliver its final; then cloud/local take the buffered segment. */
export const STT_TIMEOUT_MS = {
  live: 6_000,
  cloud: 8_000,
  local: 20_000,
} as const;
export const STT_COOLDOWN_MS = 30_000;

export interface SttSegmentResult {
  text: string;
  provider: SttProvider;
  latencyMs: number;
  fallbackFrom?: SttProvider[];
  live?: {
    model: string;
    connectMs: number;
    firstInterimMs?: number;
    finalMs: number;
  };
}

export type SttProviderFunction = (
  pcm: Float32Array,
  rate: number,
  signal?: AbortSignal,
) => Promise<{ text: string; provider: SttProvider; latencyMs?: number }>;

interface SttRouterDependencies {
  live?: SttProviderFunction;
  cloud?: SttProviderFunction;
  local?: SttProviderFunction;
  liveStream?: (options: {
    sampleRate: number;
    signal?: AbortSignal;
    onInterim?: (text: string) => void;
  }) => LiveSttStream;
  getSttMode: () => SttMode;
  getAllowCloudStt: () => boolean;
  clock?: () => number;
}

export interface SttRouter {
  transcribeSegment(
    pcm: Float32Array,
    rate: number,
    signal?: AbortSignal,
    exclude?: readonly SttProvider[],
  ): Promise<SttSegmentResult>;
  beginStreamingSession(options: {
    sampleRate: number;
    signal?: AbortSignal;
    onInterim?: (text: string) => void;
  }): LiveSttStream | null;
  reset(): void;
  finishStreamingSession(
    stream: LiveSttStream,
    pcm: Float32Array,
    rate: number,
    signal?: AbortSignal,
  ): Promise<SttSegmentResult>;
}

function abortError(): Error {
  return Object.assign(new Error('The STT request was cancelled.'), { name: 'AbortError' });
}

function timeoutWithSignal<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  ms: number,
  callerSignal: AbortSignal | undefined,
  controllers: Set<AbortController>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (callerSignal?.aborted) {
      reject(abortError());
      return;
    }
    const controller = new AbortController();
    controllers.add(controller);
    const onCallerAbort = () => controller.abort();
    let timer: ReturnType<typeof setTimeout>;
    let cleanup = () => {};
    const onControllerAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(abortError());
    };
    cleanup = () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
      controller.signal.removeEventListener('abort', onControllerAbort);
      controllers.delete(controller);
    };
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
    timer = setTimeout(() => {
      cleanup();
      controller.abort();
      reject(new Error('STT provider timed out.'));
    }, ms);
    if (callerSignal?.aborted) {
      controller.abort();
      cleanup();
      reject(abortError());
      return;
    }
    controller.signal.addEventListener('abort', onControllerAbort, { once: true });
    Promise.resolve()
      .then(() => operation(controller.signal))
      .then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error) => {
          cleanup();
          reject(error);
        },
      );
  });
}

export function createSttRouter(deps: SttRouterDependencies): SttRouter {
  const clock = deps.clock ?? (() => Date.now());
  const health = createModelCooldown(clock);
  const activeControllers = new Set<AbortController>();

  function chain(): SttProvider[] {
    const allowCloud = deps.getAllowCloudStt();
    if (!allowCloud) return ['local'];
    const preferred = deps.getSttMode();
    const standard: SttProvider[] = ['live', 'cloud', 'local'];
    return [preferred, ...standard.filter((provider) => provider !== preferred)];
  }

  async function transcribeSegment(
    pcm: Float32Array,
    rate: number,
    signal?: AbortSignal,
    exclude: readonly SttProvider[] = [],
  ): Promise<SttSegmentResult> {
    const fallbackFrom: SttProvider[] = [];
    let lastError: unknown;
    let lastEmpty: SttSegmentResult | undefined;
    let thrownCount = 0;
    for (const provider of chain()) {
      if (exclude.includes(provider)) continue;
      if (health.isBlocked(provider)) continue;
      const fn = deps[provider];
      if (!fn) continue;
      const started = performance.now();
      try {
        const raw = await timeoutWithSignal(
          (attemptSignal) => fn(pcm, rate, attemptSignal),
          STT_TIMEOUT_MS[provider],
          signal,
          activeControllers,
        );
        const text = raw.text.trim();
        if (!text) {
          fallbackFrom.push(provider);
          count('stt_fallback');
          lastEmpty = {
            text: '',
            provider,
            latencyMs: Math.round(performance.now() - started),
            fallbackFrom: [...fallbackFrom],
          };
          continue;
        }
        return {
          text,
          provider,
          latencyMs: Math.round(performance.now() - started),
          ...(fallbackFrom.length ? { fallbackFrom: [...fallbackFrom] } : {}),
        };
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
        lastError = error;
        thrownCount += 1;
        fallbackFrom.push(provider);
        count('stt_fallback');
        const kind =
          error instanceof Error && /quota|429|resource/i.test(error.message) ? 'quota' : 'server';
        const retryAt =
          kind === 'quota'
            ? cooldownUntilForError(error, kind, clock())
            : clock() + STT_COOLDOWN_MS;
        health.block(provider, retryAt);
      }
    }
    if (lastEmpty && thrownCount === 0) return lastEmpty;
    const error = new Error('stt_all_failed');
    count('stt_all_failed');
    (error as Error & { cause?: unknown }).cause = lastError;
    throw error;
  }

  function beginStreamingSession(options: {
    sampleRate: number;
    signal?: AbortSignal;
    onInterim?: (text: string) => void;
  }): LiveSttStream | null {
    if (!deps.getAllowCloudStt()) return null;
    if (deps.getSttMode() !== 'live') return null;
    if (health.isBlocked('live')) return null;
    if (!deps.liveStream) return null;
    return deps.liveStream(options);
  }

  async function finishStreamingSession(
    stream: LiveSttStream,
    pcm: Float32Array,
    rate: number,
    signal?: AbortSignal,
  ): Promise<SttSegmentResult> {
    let live: Awaited<ReturnType<LiveSttStream['finish']>> | undefined;
    try {
      live = await timeoutWithSignal(
        (attemptSignal) => stream.finish(attemptSignal),
        STT_TIMEOUT_MS.live,
        signal,
        activeControllers,
      );
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      health.block('live', clock() + STT_COOLDOWN_MS);
    }
    if (live?.text.trim()) {
      return {
        text: live.text.trim(),
        provider: 'live',
        latencyMs: live.finalMs,
        live: {
          model: live.model,
          connectMs: live.connectMs,
          firstInterimMs: live.firstInterimMs,
          finalMs: live.finalMs,
        },
      };
    }
    const fallback = await transcribeSegment(pcm, rate, signal, ['live']);
    return { ...fallback, fallbackFrom: ['live', ...(fallback.fallbackFrom ?? [])] };
  }

  return {
    transcribeSegment,
    beginStreamingSession,
    finishStreamingSession,
    reset: () => {
      for (const controller of activeControllers) controller.abort();
      activeControllers.clear();
      health.reset();
    },
  };
}

export const sttRouter = createSttRouter({
  live: async (pcm, rate, signal) => {
    const result = await liveStt.transcribe(pcm, rate, signal);
    return { text: result.text, provider: 'live', latencyMs: result.finalMs };
  },
  liveStream: (options) =>
    liveStt.beginStream({
      sampleRate: options.sampleRate,
      signal: options.signal,
      onInterim: options.onInterim,
    }),
  cloud: async (pcm, rate, signal) => {
    const result = await transcribeCloudOnly(pcm, rate, signal);
    return { text: result.text, provider: 'cloud' };
  },
  local: async (pcm, rate, signal) => {
    if (signal?.aborted) throw abortError();
    const text = await transcribePcm(pcm, rate);
    if (signal?.aborted) throw abortError();
    return { text, provider: 'local' };
  },
  getSttMode: () => voiceSettings.sttMode,
  getAllowCloudStt: () => voiceSettings.allowCloudStt,
});
