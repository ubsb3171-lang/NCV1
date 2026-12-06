import { GEMINI_MODEL } from '$lib/features/chat/services/geminiService';
import type { SttMode } from '$lib/features/settings/stores/voiceSettingsStore.svelte';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const CLOUD_SAMPLE_RATE = 16_000;
const MIN_CLOUD_SAMPLES = Math.ceil(CLOUD_SAMPLE_RATE * 0.24);
const MAX_CLOUD_SAMPLES = CLOUD_SAMPLE_RATE * 18;
const MIN_PCM_SIGNAL = 32;

export interface SttProvider {
  transcribe(samples: Float32Array, sampleRate: number): Promise<string>;
}

export type SttProviders = Readonly<Record<SttMode, SttProvider>>;

/** mono PCM (-1..1) ကို local Rust STT ဆီ raw bytes နဲ့ ပို့တယ်။ */
export async function transcribePcm(samples: Float32Array, sampleRate: number): Promise<string> {
  if (!isTauri) throw new Error('Voice က desktop app မှာသာ ရပါသည်');
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  return invoke<string>('stt_transcribe', bytes, {
    headers: { 'x-sample-rate': String(Math.round(sampleRate)) },
  });
}

export function encodeCloudPcm16(samples: Float32Array, sampleRate: number): Uint8Array | null {
  if (sampleRate !== CLOUD_SAMPLE_RATE) {
    throw new Error(`Cloud STT requires ${CLOUD_SAMPLE_RATE} Hz audio.`);
  }
  if (samples.length > MAX_CLOUD_SAMPLES) {
    throw new Error('Cloud STT audio cannot exceed 18 seconds.');
  }
  if (samples.length < MIN_CLOUD_SAMPLES) return null;

  let peak = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) throw new Error('Cloud STT audio contains an invalid sample.');
    peak = Math.max(peak, Math.abs(sample));
  }
  if (peak * 0x8000 <= MIN_PCM_SIGNAL) return null;

  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, index) => {
    const clipped = Math.max(-1, Math.min(1, sample));
    const pcm = Math.round(clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff);
    view.setInt16(index * 2, pcm, true);
  });
  return bytes;
}

export async function transcribeGeminiAudio(
  samples: Float32Array,
  sampleRate: number,
): Promise<string> {
  const pcm = encodeCloudPcm16(samples, sampleRate);
  if (!pcm) return '';
  if (!isTauri) throw new Error('Cloud STT က desktop app မှာသာ ရပါသည်');

  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('gemini_transcribe_audio', pcm, {
    headers: {
      'x-sample-rate': String(sampleRate),
      'x-model': GEMINI_MODEL,
    },
  });
}

export const localStt: SttProvider = { transcribe: transcribePcm };
export const cloudStt: SttProvider = { transcribe: transcribeGeminiAudio };

const DEFAULT_PROVIDERS: SttProviders = { cloud: cloudStt, local: localStt };

export async function transcribeWithFallback(
  mode: SttMode,
  samples: Float32Array,
  sampleRate: number,
  onCloudFailure: (error: unknown) => void,
  providers: SttProviders = DEFAULT_PROVIDERS,
): Promise<string> {
  if (mode === 'local') return providers.local.transcribe(samples, sampleRate);

  try {
    return await providers.cloud.transcribe(samples, sampleRate);
  } catch (error) {
    onCloudFailure(error);
    return providers.local.transcribe(samples, sampleRate);
  }
}
