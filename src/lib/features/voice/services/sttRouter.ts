import {
  createModelCooldown,
  cooldownUntilForError,
} from '$lib/features/chat/services/modelCooldown';
import type { LiveSttStream } from './liveStt';
import { count } from './callMetrics';
import { liveStt } from './liveStt';
import { transcribePcm } from './sttService';
import { speechToText, transcribeCloudOnly } from './speechToText';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';

export type SttProvider = 'live' | 'cloud' | 'local';
export type SttMode = SttProvider;

export const STT_TIMEOUT_MS = {
  live: 15_000,
  cloud: 8_000,
  local: 20_000,
} as const;
export const STT_COOLDOWN_MS = 30_000;

export interface SttSegmentResult {
  text: string;
  provider: SttProvider;
  latencyMs: number;
  fallbackFrom?: SttProvider[];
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
}

function timeoutWithSignal<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('The STT request was cancelled.'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('STT provider timed out.'));
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(Object.assign(new Error('The STT request was cancelled.'), { name: 'AbortError' }));
    };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        cleanup();
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        cleanup();
        reject(error);
      },
    );
  });
}

export function createSttRouter(deps: SttRouterDependencies): SttRouter {
  const clock = deps.clock ?? (() => Date.now());
  const health = createModelCooldown(clock);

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
    for (const provider of chain()) {
      if (exclude.includes(provider)) continue;
      if (health.isBlocked(provider)) continue;
      const fn = deps[provider];
      if (!fn) continue;
      const started = performance.now();
      try {
        const raw = await timeoutWithSignal(
          fn(pcm, rate, signal),
          STT_TIMEOUT_MS[provider],
          signal,
        );
        const text = raw.text.trim();
        if (!text) {
          throw new Error(`Provider returned an empty transcript after speech.`);
        }
        return {
          text,
          provider,
          latencyMs: Math.round(performance.now() - started),
          ...(fallbackFrom.length ? { fallbackFrom: [...fallbackFrom] } : {}),
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        lastError = error;
        fallbackFrom.push(provider);
        count('stt_fallback');
        const kind =
          error instanceof Error && /quota|429|resource/i.test(error.message) ? 'quota' : 'server';
        health.block(provider, cooldownUntilForError(error, kind, clock()));
      }
    }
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

  return {
    transcribeSegment,
    beginStreamingSession,
    reset: () => health.reset(),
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
    const result =
      typeof transcribeCloudOnly === 'function'
        ? await transcribeCloudOnly(pcm, rate, signal)
        : await speechToText(pcm, rate, signal);
    return { text: result.text, provider: 'cloud' };
  },
  local: async (pcm, rate) => ({
    text: await transcribePcm(pcm, rate),
    provider: 'local',
  }),
  getSttMode: () => voiceSettings.sttMode,
  getAllowCloudStt: () => voiceSettings.allowCloudStt,
});
