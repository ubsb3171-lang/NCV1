import { describe, expect, it, vi } from 'vitest';
import {
  decodePcm16MonoWav,
  EOF_SILENCE_SAMPLES,
  replayOfflineWavs,
  SOURCE_SAMPLE_RATE,
  VAD_MODEL_SHA256,
} from '../offlineVadReplay';
import { FRAME_SAMPLES } from '../sileroVad';

function makeWav(samples: number[], sampleRate = SOURCE_SAMPLE_RATE): ArrayBuffer {
  const dataLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const fourCc = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  fourCc(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  fourCc(8, 'WAVE');
  fourCc(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  fourCc(36, 'data');
  view.setUint32(40, dataLength, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2, sample, true));
  return buffer;
}

function wavFile(name: string, buffer: ArrayBuffer) {
  return {
    name,
    webkitRelativePath: `audio/${name}`,
    arrayBuffer: async () => buffer.slice(0),
  };
}

function makeRuntime(events: string[] = []) {
  return {
    reset: vi.fn(async () => {
      events.push('reset');
    }),
    infer: vi.fn(async (samples: Float32Array) => {
      events.push(`infer:${samples.length}`);
      const frames = samples.length / FRAME_SAMPLES;
      return Array.from({ length: frames }, (_, index) => {
        const frame = samples.subarray(index * FRAME_SAMPLES, (index + 1) * FRAME_SAMPLES);
        let power = 0;
        for (const sample of frame) power += sample * sample;
        return Math.sqrt(power / frame.length) > 0.1 ? 0.9 : 0;
      });
    }),
  };
}

describe('decodePcm16MonoWav', () => {
  it('decodes little-endian PCM16 mono samples to normalized float32', () => {
    const decoded = decodePcm16MonoWav(makeWav([-32768, -16384, 0, 16384, 32767], 48_000));
    expect(decoded.sampleRate).toBe(48_000);
    expect(decoded.channelCount).toBe(1);
    expect(decoded.bitsPerSample).toBe(16);
    expect(decoded.samples).toEqual(new Float32Array([-1, -0.5, 0, 0.5, 32767 / 32768]));
    expect(decoded.durationMs).toBeCloseTo((5 / 48_000) * 1000);
  });

  it('rejects stereo and non-PCM16 WAVs', () => {
    const stereo = makeWav([1, 2]);
    new DataView(stereo).setUint16(22, 2, true);
    new DataView(stereo).setUint16(32, 4, true);
    expect(() => decodePcm16MonoWav(stereo)).toThrow('Expected mono PCM16 WAV');
    expect(() => decodePcm16MonoWav(new ArrayBuffer(4))).toThrow('shorter than its RIFF header');
  });
});

describe('replayOfflineWavs', () => {
  it('uses deterministic 48-to-16 kHz conversion, EOF silence, and records the model/configuration', async () => {
    const speech = new Array(48_000).fill(10_000);
    const runtime = makeRuntime();
    const manifest = await replayOfflineWavs([wavFile('speech.wav', makeWav(speech))], runtime);
    const file = manifest.files[0];

    expect(file.status).toBe('success');
    expect(file.sha256).toMatch(/^[A-F0-9]{64}$/);
    expect(file.sourceFormat).toMatchObject({
      sampleRate: 48_000,
      channelCount: 1,
      bitsPerSample: 16,
    });
    expect(file.processing).toMatchObject({
      sourceSamples: 48_000,
      resampledSamples: 16_000,
      eofSilenceSamples: EOF_SILENCE_SAMPLES,
    });
    expect(file.processing!.totalFrames * FRAME_SAMPLES).toBe(
      file.processing!.resampledSamples +
        file.processing!.eofSilenceSamples +
        file.processing!.finalFramePaddingSamples,
    );
    expect(file.utterances.length).toBe(1);
    expect(file.utterances[0].voicedMs).toBeGreaterThanOrEqual(240);
    expect(manifest.model.sha256).toBe(VAD_MODEL_SHA256);
    expect(manifest.configuration).toMatchObject({
      startThreshold: 0.5,
      endThreshold: 0.35,
      captureFloorDb: null,
      batchFrames: 31,
      recurrentStateReset: 'before-each-source-wav',
      eofPolicy: {
        trailingSilenceMs: 580,
        partialFinalFrame: 'zero-pad-to-512-samples',
        pendingInference: 'flush-and-await',
      },
    });
    expect(runtime.infer.mock.calls.every(([samples]) => samples.length <= 16_000)).toBe(true);
  });

  it('awaits each file before resetting recurrent state for the next file', async () => {
    const events: string[] = [];
    const baseRuntime = makeRuntime(events);
    const runtime = {
      reset: baseRuntime.reset,
      infer: vi.fn(async (samples: Float32Array) => {
        events.push('inference-start');
        await new Promise((resolve) => setTimeout(resolve, 2));
        const probabilities = await baseRuntime.infer(samples);
        events.push('inference-end');
        return probabilities;
      }),
    };
    const files = [
      wavFile('first.wav', makeWav(new Array(48_000).fill(10_000))),
      wavFile('second.wav', makeWav(new Array(48_000).fill(10_000))),
    ];

    const manifest = await replayOfflineWavs(files, runtime);
    const resetIndices = events.flatMap((event, index) => (event === 'reset' ? [index] : []));

    expect(manifest.attemptedFileCount).toBe(2);
    expect(manifest.succeededFileCount).toBe(2);
    expect(resetIndices).toHaveLength(2);
    expect(events[resetIndices[0] + 1]).toBe('inference-start');
    expect(events[resetIndices[1] - 1]).toBe('inference-end');
    expect(events[resetIndices[1] + 1]).toBe('inference-start');
  });

  it('repeats measurements deterministically for the same source and deterministic inference', async () => {
    const file = wavFile('repeat.wav', makeWav(new Array(24_000).fill(12_000)));
    const first = await replayOfflineWavs([file], makeRuntime());
    const second = await replayOfflineWavs([file], makeRuntime());

    expect(second.files).toEqual(first.files);
  });

  it('keeps malformed files represented as failures and continues through all inputs', async () => {
    const runtime = makeRuntime();
    const manifest = await replayOfflineWavs(
      [
        wavFile('bad.wav', new ArrayBuffer(8)),
        wavFile('good.wav', makeWav(new Array(24_000).fill(12_000))),
      ],
      runtime,
    );

    expect(manifest.attemptedFileCount).toBe(2);
    expect(manifest.failedFileCount).toBe(1);
    expect(manifest.succeededFileCount).toBe(1);
    expect(manifest.files.map((file) => file.filename)).toEqual(['bad.wav', 'good.wav']);
    expect(manifest.files[0].status).toBe('failed');
    expect(manifest.files[0].errors).toContain('WAV is shorter than its RIFF header');
    expect(manifest.files[1].status).toBe('success');
  });

  it('distinguishes a successful file with no detected utterances from a failed file', async () => {
    const manifest = await replayOfflineWavs(
      [wavFile('silence.wav', makeWav(new Array(24_000).fill(0)))],
      makeRuntime(),
    );

    expect(manifest.files[0].status).toBe('success');
    expect(manifest.files[0].utterances).toEqual([]);
    expect(manifest.failedFileCount).toBe(0);
  });

  it('records inference failures instead of silently omitting the file', async () => {
    const runtime = makeRuntime();
    runtime.infer.mockRejectedValueOnce(new Error('inference failed'));
    const manifest = await replayOfflineWavs(
      [
        wavFile('fails.wav', makeWav(new Array(24_000).fill(12_000))),
        wavFile('continues.wav', makeWav(new Array(24_000).fill(12_000))),
      ],
      runtime,
    );

    expect(manifest.attemptedFileCount).toBe(2);
    expect(manifest.files[0].status).toBe('failed');
    expect(manifest.files[0].errors.join()).toContain('inference failed');
    expect(manifest.files[1].status).toBe('success');
  });
});
