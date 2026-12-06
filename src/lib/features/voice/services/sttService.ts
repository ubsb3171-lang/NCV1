import type { ConversationTurn } from '$lib/features/chat/services/geminiService';
import type { SttMode } from '$lib/features/settings/stores/voiceSettingsStore.svelte';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const MIN_CLOUD_SAMPLE_RATE = 8_000;
const MAX_CLOUD_SAMPLE_RATE = 96_000;
const MIN_CLOUD_DURATION_SECONDS = 0.24;
const MAX_CLOUD_DURATION_SECONDS = 18;
const MIN_PCM_SIGNAL = 32;

export interface SttProvider {
  transcribe(samples: Float32Array, sampleRate: number): Promise<string>;
}

export interface GeminiAudioReply {
  transcript: string;
  answer: string;
}

export type VoiceInputResult =
  | { kind: 'cloud'; transcript: string; answer: string }
  | { kind: 'local'; transcript: string }
  | { kind: 'empty' };

export type CloudAudioRequester = (
  samples: Float32Array,
  sampleRate: number,
  history: ConversationTurn[],
) => Promise<GeminiAudioReply | null>;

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
  if (
    !Number.isInteger(sampleRate) ||
    sampleRate < MIN_CLOUD_SAMPLE_RATE ||
    sampleRate > MAX_CLOUD_SAMPLE_RATE
  ) {
    throw new Error(
      `Cloud STT supports sample rates from ${MIN_CLOUD_SAMPLE_RATE} to ${MAX_CLOUD_SAMPLE_RATE} Hz.`,
    );
  }
  if (samples.length > sampleRate * MAX_CLOUD_DURATION_SECONDS) {
    throw new Error(`Cloud STT audio cannot exceed ${MAX_CLOUD_DURATION_SECONDS} seconds.`);
  }
  if (samples.length < Math.ceil(sampleRate * MIN_CLOUD_DURATION_SECONDS)) return null;

  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  let hasSignal = false;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    if (!Number.isFinite(sample)) throw new Error('Cloud STT audio contains an invalid sample.');
    const clipped = Math.max(-1, Math.min(1, sample));
    const pcm = Math.round(clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff);
    view.setInt16(index * 2, pcm, true);
    hasSignal ||= Math.abs(pcm) > MIN_PCM_SIGNAL;
  }
  return hasSignal ? bytes : null;
}

export const localStt: SttProvider = { transcribe: transcribePcm };

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

export async function askGeminiWithAudio(
  samples: Float32Array,
  sampleRate: number,
  history: ConversationTurn[],
): Promise<GeminiAudioReply | null> {
  const pcm = encodeCloudPcm16(samples, sampleRate);
  if (!pcm) return null;
  if (!isTauri) throw new Error('Cloud STT က desktop app မှာသာ ရပါသည်');

  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<GeminiAudioReply>('gemini_audio_reply', {
    audioBase64: encodeBase64(pcm),
    sampleRate,
    history: history.map((turn) => ({
      role: turn.role,
      text: turn.text,
    })),
  });
}

export async function collectVoiceInput(
  mode: SttMode,
  samples: Float32Array,
  sampleRate: number,
  history: ConversationTurn[],
  onCloudFailure: (error: unknown) => void,
  cloudAudio: CloudAudioRequester = askGeminiWithAudio,
  local: SttProvider = localStt,
): Promise<VoiceInputResult> {
  if (mode === 'cloud') {
    try {
      const result = await cloudAudio(samples, sampleRate, history);
      if (!result) return { kind: 'empty' };
      const transcript = result.transcript.trim();
      const answer = result.answer.trim();
      if (!transcript) return { kind: 'empty' };
      if (!answer) {
        throw new Error('Gemini returned an incomplete audio reply.');
      }
      return {
        kind: 'cloud',
        transcript,
        answer,
      };
    } catch (error) {
      onCloudFailure(error);
    }
  }

  const transcript = (await local.transcribe(samples, sampleRate)).trim();
  return transcript ? { kind: 'local', transcript } : { kind: 'empty' };
}
