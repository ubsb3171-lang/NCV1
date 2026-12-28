const SAMPLE_RATE = 16_000;
const MAX_CLASSIFICATION_SECONDS = 4;
const MAX_CLASSIFICATION_SAMPLES = SAMPLE_RATE * MAX_CLASSIFICATION_SECONDS;

export interface SpeakerStatus {
  modelInstalled: boolean;
  modelSha256: string | null;
  ownerEnrolled: boolean;
  ownerName: string | null;
  needsReenroll: boolean;
  captureMismatch?: boolean;
}

export interface SpeakerEnrollmentClip {
  pcm: Float32Array;
  voicedMs: number;
}

export interface SpeakerEnrollmentResponse {
  ok: boolean;
  reason: string | null;
  voicedMs: number;
}

export interface SpeakerClassificationResponse {
  label: 'Owner' | 'Other' | 'Unknown';
  id: string | null;
  sim: number | null;
  ownerSimilarity: number | null;
  bestOtherSimilarity: number | null;
  unknownReason: string | null;
  pitchBand: string | null;
  f0Hz: number | null;
  latencyMs: number;
}

export interface TrimmedSpeech {
  pcm: Float32Array;
  voicedMs: number;
}

export const MIN_ENROLLMENT_VOICED_MS = 15_000;
export const VAD_FRAME_SAMPLES = 512;
export const VAD_FRAME_MS = 32;

type Invoke = (
  command: string,
  bodyOrArgs?: Uint8Array | Record<string, unknown>,
  options?: { headers?: Record<string, string> },
) => Promise<unknown>;

export function trimSilence(
  pcm: Float32Array,
  sampleRate: number,
  thresholdDbfs = -45,
): TrimmedSpeech {
  const frameSize = Math.max(1, Math.round(sampleRate / 100));
  const threshold = 10 ** (thresholdDbfs / 20);
  let first = -1;
  let last = -1;
  for (let offset = 0; offset + frameSize <= pcm.length; offset += frameSize) {
    let sum = 0;
    for (let index = offset; index < offset + frameSize; index += 1) {
      sum += pcm[index] * pcm[index];
    }

    const rms = Math.sqrt(sum / frameSize);
    if (rms >= threshold) {
      if (first < 0) first = offset;
      last = offset + frameSize;
    }
  }
  if (first < 0 || last < 0) {
    return { pcm: new Float32Array(), voicedMs: 0 };
  }
  const trimmed = pcm.slice(first, last);
  return {
    pcm: trimmed,
    voicedMs: Math.round(((last - first) / sampleRate) * 1000),
  };
}

export async function computeVadVoicedMs(
  pcm: Float32Array,
  infer: (pcm: Float32Array) => Promise<number[]>,
): Promise<number> {
  if (pcm.length === 0) return 0;
  const frameCount = Math.ceil(pcm.length / VAD_FRAME_SAMPLES);
  const padded = new Float32Array(frameCount * VAD_FRAME_SAMPLES);
  padded.set(pcm);
  const probabilities = await infer(padded);
  if (probabilities.length !== frameCount) {
    throw new Error(
      `Silero VAD returned ${probabilities.length} probabilities for ${frameCount} frames`,
    );
  }
  return probabilities.reduce(
    (voicedMs, probability) => voicedMs + (probability >= 0.5 ? VAD_FRAME_MS : 0),
    0,
  );
}

export function isEnrollmentVoicedTimeEnough(voicedMs: number): boolean {
  return voicedMs >= MIN_ENROLLMENT_VOICED_MS;
}

function toBytes(pcm: Float32Array): Uint8Array {
  return new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
}

export function createSpeakerIdService(invoke: Invoke) {
  return {
    async status(agc?: boolean): Promise<SpeakerStatus> {
      return (await invoke('spk_status', agc === undefined ? undefined : { agc })) as SpeakerStatus;
    },

    async enroll(
      name: string,
      clips: SpeakerEnrollmentClip[],
      agc?: boolean,
    ): Promise<SpeakerEnrollmentResponse> {
      const totalSamples = clips.reduce((sum, clip) => sum + clip.pcm.length, 0);
      const pcm = new Float32Array(totalSamples);
      let offset = 0;
      for (const clip of clips) {
        pcm.set(clip.pcm, offset);
        offset += clip.pcm.length;
      }
      const metadata = clips.map((clip) => ({
        samples: clip.pcm.length,
        voicedMs: clip.voicedMs,
      }));
      const headers: Record<string, string> = {
        'x-spk-owner-name': encodeURIComponent(name),
        'x-spk-clips': JSON.stringify(metadata),
      };
      if (agc !== undefined) {
        headers['x-spk-capture-agc'] = String(agc);
      }
      return (await invoke('spk_enroll', toBytes(pcm), {
        headers,
      })) as SpeakerEnrollmentResponse;
    },

    async classify(pcm: Float32Array, voicedMs: number): Promise<SpeakerClassificationResponse> {
      const capped = pcm.subarray(0, MAX_CLASSIFICATION_SAMPLES);
      const maximumVoicedMs = Math.round((capped.length / SAMPLE_RATE) * 1000);
      const cappedVoicedMs = Math.min(Math.max(0, voicedMs), maximumVoicedMs);
      try {
        return (await invoke('spk_classify', toBytes(capped), {
          headers: {
            'x-spk-voiced-ms': String(cappedVoicedMs),
          },
        })) as SpeakerClassificationResponse;
      } catch {
        return {
          label: 'Unknown',
          id: null,
          sim: null,
          ownerSimilarity: null,
          bestOtherSimilarity: null,
          unknownReason: 'error',
          pitchBand: null,
          f0Hz: null,
          latencyMs: 0,
        };
      }
    },

    async resetCall(): Promise<void> {
      await invoke('spk_reset_call');
    },

    async deleteOwner(): Promise<void> {
      await invoke('spk_delete_owner');
    },

    async unload(): Promise<void> {
      await invoke('spk_unload');
    },
  };
}

export const speakerIdService = createSpeakerIdService(async (command, bytes, options) => {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(command, bytes as Uint8Array, options as { headers: HeadersInit });
});
