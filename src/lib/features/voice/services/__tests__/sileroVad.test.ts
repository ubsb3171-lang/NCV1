import { describe, expect, it, vi } from 'vitest';
import { FRAME_SAMPLES, SileroVad, type SileroOptions } from '../sileroVad';

/** Audio whose per-frame "probability" is encoded in the first sample of each 512-sample frame. */
function audio(probs: number[]): Float32Array {
  const out = new Float32Array(probs.length * FRAME_SAMPLES);
  probs.forEach((p, i) => (out[i * FRAME_SAMPLES] = p));
  return out;
}

const fakeInfer = async (frames: Float32Array) =>
  Array.from({ length: frames.length / FRAME_SAMPLES }, (_, i) => frames[i * FRAME_SAMPLES]);

const settle = () => new Promise((r) => setTimeout(r, 0));

function make(extra: Partial<SileroOptions> = {}) {
  const events = {
    start: vi.fn(),
    utterance: vi.fn(),
    misfire: vi.fn(),
    failure: vi.fn(),
    frames: [] as Array<{ state: string; voicedMs: number; quietMs: number }>,
  };
  const vad = new SileroVad({
    infer: fakeInfer,
    silenceMs: 320, // 10 frames, keeps tests short
    onSpeechStart: events.start,
    onUtterance: events.utterance,
    onMisfire: events.misfire,
    onFailure: events.failure,
    onFrame: (i) => events.frames.push(i),
    ...extra,
  });
  return { vad, events };
}

const speech = (n: number) => Array(n).fill(0.9);
const quiet = (n: number) => Array(n).fill(0.02);

describe('SileroVad', () => {
  it('detects start after minSpeechMs and returns the utterance with pre-roll', async () => {
    const { vad, events } = make();
    vad.push(audio([...quiet(10), ...speech(12), ...quiet(10)]));
    await settle();
    expect(events.start).toHaveBeenCalledTimes(1);
    expect(events.utterance).toHaveBeenCalledTimes(1);
    const pcm = events.utterance.mock.calls[0][0] as Float32Array;
    // pre-roll (8 frames) + 3 start frames are in the buffer along with the rest of the speech and the quiet tail
    expect(pcm.length / FRAME_SAMPLES).toBeGreaterThanOrEqual(12 + 8);
    expect(events.misfire).not.toHaveBeenCalled();
  });

  it('treats a very short burst as a misfire, not an utterance', async () => {
    const { vad, events } = make();
    vad.push(audio([...quiet(3), ...speech(3), ...quiet(14)]));
    await settle();
    expect(events.start).toHaveBeenCalledTimes(1);
    expect(events.utterance).not.toHaveBeenCalled();
    expect(events.misfire).toHaveBeenCalledTimes(1);
  });

  it('ignores a blip shorter than minSpeechMs entirely', async () => {
    const { vad, events } = make();
    vad.push(audio([...quiet(3), 0.9, 0.9, ...quiet(14)]));
    await settle();
    expect(events.start).not.toHaveBeenCalled();
    expect(events.misfire).not.toHaveBeenCalled();
  });

  it('handles pushes that are not multiples of 512 samples', async () => {
    const { vad, events } = make();
    const full = audio([...speech(12), ...quiet(12)]);
    for (let i = 0; i < full.length; i += 700) vad.push(full.subarray(i, i + 700));
    await settle();
    expect(events.utterance).toHaveBeenCalledTimes(1);
  });

  it('copies pushed samples (the caller may reuse its buffer)', async () => {
    const { vad, events } = make({ batchFrames: 1, maxBacklogBatches: 100 });
    const buf = audio(speech(12));
    vad.push(buf);
    buf.fill(0);
    vad.push(audio(quiet(12)));
    await settle();
    const pcm = events.utterance.mock.calls[0][0] as Float32Array;
    expect(pcm[0]).toBeCloseTo(0.9, 5);
  });

  it('reports speaking progress per frame (for barge-in)', async () => {
    const { vad, events } = make();
    vad.push(audio([...speech(10), ...quiet(3)]));
    await settle();
    const speaking = events.frames.filter((f) => f.state === 'speaking');
    expect(speaking.length).toBeGreaterThan(5);
    expect(Math.max(...speaking.map((f) => f.voicedMs))).toBeGreaterThanOrEqual(320);
    expect(speaking.at(-1)?.quietMs).toBeGreaterThan(0);
  });

  it('keeps going through short pauses inside one utterance', async () => {
    const { vad, events } = make();
    vad.push(audio([...speech(8), ...quiet(5), ...speech(8), ...quiet(12)]));
    await settle();
    expect(events.utterance).toHaveBeenCalledTimes(1);
  });

  it('cuts a very long utterance at maxUtteranceMs', async () => {
    const { vad, events } = make({ maxUtteranceMs: 640, maxBacklogBatches: 100 });
    vad.push(audio(speech(40)));
    await settle();
    expect(events.utterance).toHaveBeenCalled();
  });

  it('calls onFailure once and stops when inference throws', async () => {
    const { vad, events } = make({ infer: async () => Promise.reject(new Error('no model')) });
    vad.push(audio(speech(6)));
    await settle();
    vad.push(audio(speech(6)));
    await settle();
    expect(events.failure).toHaveBeenCalledTimes(1);
    expect(vad.isFailed).toBe(true);
    expect(events.start).not.toHaveBeenCalled();
  });

  it('fails on an unexpected result shape (e.g. a mocked invoke returning 1)', async () => {
    const { vad, events } = make({ infer: (async () => 1) as unknown as SileroOptions['infer'] });
    vad.push(audio(speech(4)));
    await settle();
    expect(events.failure).toHaveBeenCalledTimes(1);
  });

  it('fails on out-of-range or wrong-length probabilities', async () => {
    const wrongLen = make({ infer: async () => [0.5] });
    wrongLen.vad.push(audio(speech(4)));
    await settle();
    expect(wrongLen.events.failure).toHaveBeenCalledTimes(1);

    const bad = make({ infer: async (f) => Array(f.length / FRAME_SAMPLES).fill(7) });
    bad.vad.push(audio(speech(4)));
    await settle();
    expect(bad.events.failure).toHaveBeenCalledTimes(1);
  });

  it('reset() discards in-flight results and clears the model state', async () => {
    const resetModel = vi.fn().mockResolvedValue(undefined);
    let release: (v: number[]) => void = () => {};
    const { vad, events } = make({
      resetModel,
      infer: () => new Promise<number[]>((r) => (release = r)),
    });
    vad.push(audio(speech(2)));
    await settle();
    vad.reset();
    release([0.9, 0.9]);
    await settle();
    expect(resetModel).toHaveBeenCalledTimes(1);
    expect(events.frames).toHaveLength(0);
  });

  it('fails when inference falls too far behind', async () => {
    const { vad, events } = make({
      maxBacklogBatches: 2,
      infer: () => new Promise<number[]>(() => {}),
    });
    vad.push(audio(speech(10)));
    await settle();
    expect(events.failure).toHaveBeenCalledTimes(1);
  });

  it('ends brief utterances sooner using shortSilenceMs', async () => {
    const { vad, events } = make({
      silenceMs: 640,
      shortSilenceMs: 320,
      shortUtteranceMs: 1_000,
    });
    vad.push(audio([...speech(10), ...quiet(10)]));
    await settle();
    expect(events.utterance).toHaveBeenCalledTimes(1);
  });

  it('emits initial PCM on start, streams speech frames, and supports flushEarly()', async () => {
    const frames: Float32Array[] = [];
    const { vad, events } = make({
      silenceMs: 1_000,
      onSpeechFrame: (frame) => frames.push(frame),
    });
    vad.push(audio([...quiet(4), ...speech(10), ...quiet(2)]));
    await settle();
    expect(events.start).toHaveBeenCalledTimes(1);
    const initial = events.start.mock.calls[0][0] as Float32Array;
    expect(initial.length).toBeGreaterThanOrEqual(3 * FRAME_SAMPLES);
    expect(frames.length).toBeGreaterThanOrEqual(9);
    expect(events.utterance).not.toHaveBeenCalled();

    expect(vad.flushEarly()).toBe(true);
    expect(events.utterance).toHaveBeenCalledTimes(1);
    expect(vad.flushEarly()).toBe(false);
  });
});
