import { resamplePcm } from './audioResampler';
import {
  FRAME_MS,
  FRAME_SAMPLES,
  SileroVad,
  type SileroOptions,
  type UtteranceLevelInfo,
} from './sileroVad';

export const SLR80_WAV_COUNT = 599;
export const VAD_SAMPLE_RATE = 16_000;
export const SOURCE_SAMPLE_RATE = 48_000;
export const REPLAY_BATCH_FRAMES = 31;
export const MAX_VAD_REQUEST_SAMPLES = 16_000;
export const EOF_SILENCE_MS = 580;
export const EOF_SILENCE_SAMPLES = (EOF_SILENCE_MS * VAD_SAMPLE_RATE) / 1000;
export const VAD_MODEL_SHA256 = 'F6F4407B41E05E277E7F5CFD9B9AE957B1DFE763C6076A934734C0B448E09B31';

const REPLAY_SEGMENTATION_OPTIONS = {
  startThreshold: 0.5,
  endThreshold: 0.35,
  minSpeechMs: 96,
  minUtteranceMs: 240,
  silenceMs: 580,
  shortSilenceMs: 450,
  shortUtteranceMs: 1_200,
  maxUtteranceMs: 18_000,
  preRollMs: 256,
} satisfies Pick<
  SileroOptions,
  | 'startThreshold'
  | 'endThreshold'
  | 'minSpeechMs'
  | 'minUtteranceMs'
  | 'silenceMs'
  | 'shortSilenceMs'
  | 'shortUtteranceMs'
  | 'maxUtteranceMs'
  | 'preRollMs'
>;

export interface OfflineWavFile {
  name: string;
  webkitRelativePath?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface DecodedPcm16MonoWav {
  sampleRate: number;
  channelCount: number;
  bitsPerSample: number;
  durationMs: number;
  samples: Float32Array;
}

export interface OfflineVadRuntime {
  reset: () => Promise<void>;
  infer: (samples: Float32Array) => Promise<number[]>;
}

export interface OfflineVadUtterance {
  index: number;
  voicedMs: number;
}

export interface OfflineVadFileResult {
  filename: string;
  relativePath: string;
  sha256: string | null;
  sourceFormat: {
    sampleRate: number | null;
    channelCount: number | null;
    bitsPerSample: number | null;
    durationMs: number | null;
  };
  processing: {
    sourceSamples: number;
    resampledSamples: number;
    eofSilenceSamples: number;
    finalFramePaddingSamples: number;
    totalFrames: number;
  } | null;
  status: 'success' | 'failed';
  utterances: OfflineVadUtterance[];
  errors: string[];
}

export interface OfflineVadManifest {
  schemaVersion: 1;
  measurement: 'offline-production-silero-utterance-voiced-ms';
  model: {
    path: 'src-tauri/resources/vad/silero_vad.onnx';
    sha256: string;
  };
  configuration: {
    sampleRate: number;
    frameSamples: number;
    frameMs: number;
    startThreshold: number;
    endThreshold: number;
    minSpeechMs: number;
    minUtteranceMs: number;
    silenceMs: number;
    shortSilenceMs: number;
    shortUtteranceMs: number;
    maxUtteranceMs: number;
    preRollMs: number;
    captureFloorDb: null;
    batchFrames: number;
    maxSamplesPerInference: number;
    recurrentStateReset: 'before-each-source-wav';
    resampler: {
      identity: 'Nova resamplePcm';
      version: 'area-average-downsample-v1';
      conversion: '48 kHz mono float32 to 16 kHz by averaging each 3-sample interval';
    };
    eofPolicy: {
      trailingSilenceMs: number;
      partialFinalFrame: 'zero-pad-to-512-samples';
      pendingInference: 'flush-and-await';
      openUtterance: 'finish-after-eof-silence';
    };
  };
  attemptedFileCount: number;
  succeededFileCount: number;
  failedFileCount: number;
  files: OfflineVadFileResult[];
}

function readFourCc(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

export function decodePcm16MonoWav(buffer: ArrayBuffer): DecodedPcm16MonoWav {
  if (buffer.byteLength < 12) throw new Error('WAV is shorter than its RIFF header');
  const view = new DataView(buffer);
  if (readFourCc(view, 0) !== 'RIFF' || readFourCc(view, 8) !== 'WAVE') {
    throw new Error('Expected a RIFF/WAVE file');
  }

  const riffEnd = 8 + view.getUint32(4, true);
  if (riffEnd > buffer.byteLength) throw new Error('WAV RIFF size exceeds file length');
  let format: {
    code: number;
    channels: number;
    sampleRate: number;
    blockAlign: number;
    bits: number;
  } | null = null;
  let dataOffset: number | null = null;
  let dataLength = 0;
  let offset = 12;

  while (offset + 8 <= riffEnd) {
    const chunkId = readFourCc(view, offset);
    const chunkLength = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;
    const chunkEnd = payloadOffset + chunkLength;
    if (chunkEnd > riffEnd) throw new Error(`WAV ${chunkId} chunk exceeds RIFF size`);

    if (chunkId === 'fmt ') {
      if (chunkLength < 16) throw new Error('WAV fmt chunk is too short');
      format = {
        code: view.getUint16(payloadOffset, true),
        channels: view.getUint16(payloadOffset + 2, true),
        sampleRate: view.getUint32(payloadOffset + 4, true),
        blockAlign: view.getUint16(payloadOffset + 12, true),
        bits: view.getUint16(payloadOffset + 14, true),
      };
    } else if (chunkId === 'data') {
      if (dataOffset !== null) throw new Error('WAV has multiple data chunks');
      dataOffset = payloadOffset;
      dataLength = chunkLength;
    }

    offset = chunkEnd + (chunkLength % 2);
  }

  if (!format) throw new Error('WAV is missing its fmt chunk');
  if (dataOffset === null) throw new Error('WAV is missing its data chunk');
  if (format.code !== 1 || format.channels !== 1 || format.bits !== 16 || format.blockAlign !== 2) {
    throw new Error(
      `Expected mono PCM16 WAV; received format=${format.code}, channels=${format.channels}, bits=${format.bits}`,
    );
  }
  if (format.sampleRate <= 0) throw new Error('WAV sample rate must be positive');
  if (dataLength === 0 || dataLength % format.blockAlign !== 0) {
    throw new Error('WAV data chunk is empty or not aligned to PCM samples');
  }

  const sampleCount = dataLength / format.blockAlign;
  const samples = new Float32Array(sampleCount);
  for (let index = 0; index < sampleCount; index += 1) {
    samples[index] = view.getInt16(dataOffset + index * 2, true) / 32_768;
  }
  return {
    sampleRate: format.sampleRate,
    channelCount: format.channels,
    bitsPerSample: format.bits,
    durationMs: (sampleCount / format.sampleRate) * 1000,
    samples,
  };
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Web Crypto SHA-256 is unavailable');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptyResult(file: OfflineWavFile): OfflineVadFileResult {
  return {
    filename: file.name,
    relativePath: file.webkitRelativePath || file.name,
    sha256: null,
    sourceFormat: {
      sampleRate: null,
      channelCount: null,
      bitsPerSample: null,
      durationMs: null,
    },
    processing: null,
    status: 'failed',
    utterances: [],
    errors: [],
  };
}

export async function replayOfflineWavs(
  files: readonly OfflineWavFile[],
  runtime: OfflineVadRuntime,
  onProgress?: (completed: number, total: number) => void,
): Promise<OfflineVadManifest> {
  const results: OfflineVadFileResult[] = [];

  for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
    const file = files[fileIndex];
    const result = emptyResult(file);
    let inferenceError: string | null = null;
    let pendingLevel: UtteranceLevelInfo | null = null;

    try {
      const sourceBuffer = await file.arrayBuffer();
      result.sha256 = await sha256Hex(sourceBuffer);
      const decoded = decodePcm16MonoWav(sourceBuffer);
      result.sourceFormat = {
        sampleRate: decoded.sampleRate,
        channelCount: decoded.channelCount,
        bitsPerSample: decoded.bitsPerSample,
        durationMs: decoded.durationMs,
      };
      if (decoded.sampleRate !== SOURCE_SAMPLE_RATE) {
        throw new Error(`Expected ${SOURCE_SAMPLE_RATE} Hz WAV, got ${decoded.sampleRate} Hz`);
      }

      const resampled = resamplePcm(decoded.samples, SOURCE_SAMPLE_RATE, VAD_SAMPLE_RATE);
      if (resampled.length === 0) throw new Error('Resampled WAV is empty');
      const eofSilence = new Float32Array(EOF_SILENCE_SAMPLES);
      const replaySamples = new Float32Array(resampled.length + eofSilence.length);
      replaySamples.set(resampled);
      replaySamples.set(eofSilence, resampled.length);
      const finalFramePaddingSamples =
        (FRAME_SAMPLES - (replaySamples.length % FRAME_SAMPLES)) % FRAME_SAMPLES;
      result.processing = {
        sourceSamples: decoded.samples.length,
        resampledSamples: resampled.length,
        eofSilenceSamples: eofSilence.length,
        finalFramePaddingSamples,
        totalFrames: Math.ceil(replaySamples.length / FRAME_SAMPLES),
      };

      await runtime.reset();
      const vad = new SileroVad({
        infer: async (samples) => {
          if (samples.length > MAX_VAD_REQUEST_SAMPLES) {
            throw new Error(`VAD batch exceeds ${MAX_VAD_REQUEST_SAMPLES} samples`);
          }
          return runtime.infer(samples);
        },
        resetModel: runtime.reset,
        ...REPLAY_SEGMENTATION_OPTIONS,
        batchFrames: REPLAY_BATCH_FRAMES,
        captureFloorDb: () => null,
        onUtteranceLevel: (info) => {
          pendingLevel = info;
        },
        onUtterance: () => {
          if (pendingLevel === null) {
            throw new Error('SileroVad emitted an utterance without level metadata');
          }
          result.utterances.push({
            index: result.utterances.length,
            voicedMs: pendingLevel.voicedMs,
          });
          pendingLevel = null;
        },
        onMisfire: () => {
          pendingLevel = null;
        },
        onFailure: (error) => {
          inferenceError = errorText(error);
        },
      });

      vad.push(replaySamples);
      await vad.finishInput();
      if (vad.isFailed) throw new Error(inferenceError ?? 'SileroVad failed during replay');
      result.status = 'success';
    } catch (error) {
      result.errors.push(errorText(error));
    }

    results.push(result);
    onProgress?.(fileIndex + 1, files.length);
  }

  const succeededFileCount = results.filter((result) => result.status === 'success').length;
  return {
    schemaVersion: 1,
    measurement: 'offline-production-silero-utterance-voiced-ms',
    model: {
      path: 'src-tauri/resources/vad/silero_vad.onnx',
      sha256: VAD_MODEL_SHA256,
    },
    configuration: {
      sampleRate: VAD_SAMPLE_RATE,
      frameSamples: FRAME_SAMPLES,
      frameMs: FRAME_MS,
      ...REPLAY_SEGMENTATION_OPTIONS,
      captureFloorDb: null,
      batchFrames: REPLAY_BATCH_FRAMES,
      maxSamplesPerInference: MAX_VAD_REQUEST_SAMPLES,
      recurrentStateReset: 'before-each-source-wav',
      resampler: {
        identity: 'Nova resamplePcm',
        version: 'area-average-downsample-v1',
        conversion: '48 kHz mono float32 to 16 kHz by averaging each 3-sample interval',
      },
      eofPolicy: {
        trailingSilenceMs: EOF_SILENCE_MS,
        partialFinalFrame: 'zero-pad-to-512-samples',
        pendingInference: 'flush-and-await',
        openUtterance: 'finish-after-eof-silence',
      },
    },
    attemptedFileCount: results.length,
    succeededFileCount,
    failedFileCount: results.length - succeededFileCount,
    files: results,
  };
}
