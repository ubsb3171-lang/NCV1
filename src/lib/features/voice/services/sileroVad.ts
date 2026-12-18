/**
 * sileroVad.ts — turn detection on top of Silero speech probabilities (Phase 3).
 *
 * Pure TypeScript: the probability source is injected (`infer`), so this runs against the Rust
 * `vad_process` command in the app and against a fake in unit tests. Nothing here touches the DOM.
 *
 * Input: mono 16 kHz float32. Frames are 512 samples (32 ms), the size Silero expects.
 * Output: callbacks (speech start, per-frame info, finished utterance, misfire).
 * Any inference failure calls `onFailure` once and the detector stops, so the caller can fall back
 * to the RMS detector without the call dying.
 */

export const FRAME_SAMPLES = 512;
export const FRAME_MS = 32;

export interface VadFrameInfo {
  state: 'idle' | 'speaking';
  /** ms of voiced audio (prob >= endThreshold) since this speech started */
  voicedMs: number;
  /** ms of consecutive non-voiced audio at the end (0 while talking) */
  quietMs: number;
  prob: number;
  /** RMS level for this 32 ms frame, in dBFS. */
  rmsDb: number;
}

export interface SileroOptions {
  /** Returns one probability per 512-sample frame, in order. Length must equal frames. */
  infer: (frames: Float32Array) => Promise<number[]>;
  /** Clears the model's recurrent state (called from reset()). Errors are ignored. */
  resetModel?: () => Promise<unknown>;
  startThreshold?: number;
  endThreshold?: number;
  /** consecutive voiced audio needed before speech "starts" */
  minSpeechMs?: number;
  /** utterances with less voiced audio than this are misfires (coughs, clicks) */
  minUtteranceMs?: number;
  /** quiet needed to end an utterance */
  silenceMs?: number;
  /** shorter quiet wait when the utterance has been brief so far */
  shortSilenceMs?: number;
  /** utterances up to this voiced duration use shortSilenceMs */
  shortUtteranceMs?: number;
  maxUtteranceMs?: number;
  preRollMs?: number;
  /** frames sent to the model per call (more = fewer IPC calls, more latency) */
  batchFrames?: number;
  /** if inference falls this many batches behind, treat it as a failure */
  maxBacklogBatches?: number;
  onSpeechStart?: (initialPcm: Float32Array) => void;
  onSpeechFrame?: (frame: Float32Array) => void;
  onFrame?: (info: VadFrameInfo) => void;
  onUtterance?: (pcm: Float32Array) => void;
  onMisfire?: () => void;
  onFailure?: (error: unknown) => void;
}

export class SileroVad {
  private readonly o: Required<
    Pick<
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
      | 'batchFrames'
      | 'maxBacklogBatches'
    >
  > &
    SileroOptions;

  private carry = new Float32Array(0); // < 1 frame of leftover samples
  private ready: Float32Array[] = []; // full frames waiting for a batch
  private chain: Promise<void> = Promise.resolve();
  private backlog = 0;
  private epoch = 0;
  private failed = false;

  // state machine
  private ring: Float32Array[] = [];
  private voicedRun = 0;
  private speaking = false;
  private buffer: Float32Array[] = [];
  private voicedFrames = 0;
  private quietFrames = 0;

  constructor(options: SileroOptions) {
    this.o = {
      startThreshold: 0.5,
      endThreshold: 0.35,
      minSpeechMs: 96,
      minUtteranceMs: 240,
      silenceMs: 580,
      shortSilenceMs: 450,
      shortUtteranceMs: 1_200,
      maxUtteranceMs: 18_000,
      preRollMs: 256,
      batchFrames: 2,
      maxBacklogBatches: 16,
      ...options,
    };
  }

  get isFailed(): boolean {
    return this.failed;
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  /** Copy of the audio buffered so far in the current utterance (empty when idle). */
  currentPcm(): Float32Array {
    if (!this.speaking || this.buffer.length === 0) return new Float32Array(0);
    return this.joinFrames(this.buffer);
  }

  /** Feed any amount of 16 kHz mono samples. The input array is copied. */
  push(samples: Float32Array): void {
    if (this.failed || samples.length === 0) return;
    const all = new Float32Array(this.carry.length + samples.length);
    all.set(this.carry, 0);
    all.set(samples, this.carry.length);
    const full = Math.floor(all.length / FRAME_SAMPLES);
    for (let i = 0; i < full; i++) {
      this.ready.push(all.slice(i * FRAME_SAMPLES, (i + 1) * FRAME_SAMPLES));
    }
    this.carry = all.slice(full * FRAME_SAMPLES);
    while (this.ready.length >= this.o.batchFrames)
      this.dispatch(this.ready.splice(0, this.o.batchFrames));
  }

  /** Ends the current utterance early (if enough voiced audio was captured). Returns true if flushed. */
  flushEarly(): boolean {
    if (this.failed || !this.speaking || this.voicedFrames * FRAME_MS < this.o.minUtteranceMs) {
      return false;
    }
    this.finish();
    return true;
  }

  /** Drop everything in flight and return to idle (also resets the model state). */
  reset(): void {
    this.epoch++;
    this.carry = new Float32Array(0);
    this.ready = [];
    this.clearMachine();
    void Promise.resolve(this.o.resetModel?.()).catch(() => undefined);
  }

  private clearMachine(): void {
    this.ring = [];
    this.voicedRun = 0;
    this.speaking = false;
    this.buffer = [];
    this.voicedFrames = 0;
    this.quietFrames = 0;
  }

  private dispatch(frames: Float32Array[]): void {
    if (this.backlog >= this.o.maxBacklogBatches) {
      this.fail(new Error('VAD inference is too slow'));
      return;
    }
    this.backlog++;
    const epoch = this.epoch;
    const joined = new Float32Array(frames.length * FRAME_SAMPLES);
    frames.forEach((f, i) => joined.set(f, i * FRAME_SAMPLES));
    this.chain = this.chain.then(async () => {
      try {
        if (this.failed || epoch !== this.epoch) return;
        const probs = await this.o.infer(joined);
        if (this.failed || epoch !== this.epoch) return;
        if (
          !Array.isArray(probs) ||
          probs.length !== frames.length ||
          !probs.every((p) => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1)
        ) {
          throw new Error('VAD returned an unexpected result');
        }
        frames.forEach((frame, i) => this.step(frame, probs[i]));
      } catch (error) {
        if (epoch === this.epoch) this.fail(error);
      } finally {
        this.backlog--;
      }
    });
  }

  private fail(error: unknown): void {
    if (this.failed) return;
    this.failed = true;
    this.epoch++;
    this.clearMachine();
    this.o.onFailure?.(error);
  }

  private step(frame: Float32Array, prob: number): void {
    const {
      startThreshold,
      endThreshold,
      minSpeechMs,
      silenceMs,
      shortSilenceMs,
      shortUtteranceMs,
      maxUtteranceMs,
    } = this.o;

    if (!this.speaking) {
      this.ring.push(frame);
      const cap = Math.ceil((this.o.preRollMs + minSpeechMs) / FRAME_MS);
      if (this.ring.length > cap) this.ring.shift();
      this.voicedRun = prob >= startThreshold ? this.voicedRun + 1 : 0;
      if (this.voicedRun * FRAME_MS >= minSpeechMs) {
        this.speaking = true;
        this.buffer = [...this.ring];
        this.ring = [];
        this.voicedFrames = this.voicedRun;
        this.quietFrames = 0;
        this.o.onSpeechStart?.(this.joinFrames(this.buffer));
        this.emitFrame(prob);
      } else {
        this.emitFrame(prob);
      }
      return;
    }

    this.buffer.push(frame);
    this.o.onSpeechFrame?.(frame);
    if (prob >= endThreshold) {
      this.voicedFrames++;
      this.quietFrames = 0;
    } else {
      this.quietFrames++;
    }
    this.emitFrame(prob);

    const targetSilenceMs =
      this.voicedFrames * FRAME_MS <= shortUtteranceMs
        ? Math.min(silenceMs, shortSilenceMs)
        : silenceMs;
    if (
      this.quietFrames * FRAME_MS >= targetSilenceMs ||
      this.buffer.length * FRAME_MS >= maxUtteranceMs
    ) {
      this.finish();
    }
  }

  private emitFrame(prob: number): void {
    const frame = this.speaking ? this.buffer.at(-1) : this.ring.at(-1);
    let sum = 0;
    if (frame) {
      for (const sample of frame) sum += sample * sample;
    }
    const rms = frame?.length ? Math.sqrt(sum / frame.length) : 0;
    const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -120;
    this.o.onFrame?.({
      state: this.speaking ? 'speaking' : 'idle',
      voicedMs: this.speaking ? this.voicedFrames * FRAME_MS : 0,
      quietMs: this.speaking ? this.quietFrames * FRAME_MS : 0,
      prob,
      rmsDb,
    });
  }

  private finish(): void {
    const voicedMs = this.voicedFrames * FRAME_MS;
    const frames = this.buffer;
    this.clearMachine();
    if (voicedMs < this.o.minUtteranceMs) {
      this.o.onMisfire?.();
      this.o.onFrame?.({ state: 'idle', voicedMs: 0, quietMs: 0, prob: 0, rmsDb: -120 });
      return;
    }
    const pcm = this.joinFrames(frames);
    this.o.onUtterance?.(pcm);
    this.o.onFrame?.({ state: 'idle', voicedMs: 0, quietMs: 0, prob: 0, rmsDb: -120 });
  }

  private joinFrames(frames: readonly Float32Array[]): Float32Array {
    const pcm = new Float32Array(frames.length * FRAME_SAMPLES);
    frames.forEach((f, i) => pcm.set(f, i * FRAME_SAMPLES));
    return pcm;
  }
}
