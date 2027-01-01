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

import { CaptureGate, framePower, percentile, powerToDb } from './captureGate';

export const FRAME_SAMPLES = 512;
export const FRAME_MS = 32;

export interface UtteranceLevelInfo {
  medianDb: number;
  windowP10Db: number;
  windowMedianDb: number;
  peakDb: number;
  noiseDb: number;
  snrDb: number;
  voicedMs: number;
  floorDb: number | null;
}

export interface GateRejectInfo {
  durationMs: number;
  peakWindowDb: number;
  floorDb: number | null;
}

export interface VadFrameInfo {
  state: 'idle' | 'speaking';
  /** ms of voiced audio (prob >= endThreshold) since this speech started */
  voicedMs: number;
  /** ms of consecutive non-voiced audio at the end (0 while talking) */
  quietMs: number;
  prob: number;
  /** Ungated speech probability from Silero, even when the capture gate closes. */
  rawProb: number;
  /** RMS level for this 32 ms frame, in dBFS. */
  rmsDb: number;
  windowDb: number;
  gateOpen: boolean;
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
  /** Dynamic dBFS threshold. Called once for every processed audio frame. */
  captureFloorDb?: () => number | null;
  onSpeechStart?: (initialPcm: Float32Array) => void;
  onSpeechFrame?: (frame: Float32Array) => void;
  onFrame?: (info: VadFrameInfo) => void;
  onUtterance?: (pcm: Float32Array) => void;
  onMisfire?: () => void;
  onUtteranceLevel?: (info: UtteranceLevelInfo) => void;
  onGateReject?: (info: GateRejectInfo) => void;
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
  private ringMetrics: Array<{
    frameDb: number;
    windowDb: number;
    prob: number;
    gateOpen: boolean;
  }> = [];
  private voicedRun = 0;
  private speaking = false;
  private buffer: Float32Array[] = [];
  private voicedFrames = 0;
  private quietFrames = 0;
  private readonly captureGate = new CaptureGate();
  private noiseFrameDbs: number[] = [];
  private utteranceFrameDbs: number[] = [];
  private utteranceWindowDbs: number[] = [];
  private utterancePeakDb = -120;
  private lastWindowDb = -120;
  private lastGateOpen = true;
  private gateRejectFrames = 0;
  private gateRejectQuietFrames = 0;
  private gateRejectPeakWindowDb = -120;
  private gateRejectFloorDb: number | null = null;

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

  /** Flush partial input, wait for queued inference, and close any remaining utterance. */
  async finishInput(): Promise<void> {
    if (this.failed) {
      await this.chain;
      return;
    }
    if (this.carry.length > 0) {
      const finalFrame = new Float32Array(FRAME_SAMPLES);
      finalFrame.set(this.carry);
      this.ready.push(finalFrame);
      this.carry = new Float32Array(0);
    }
    while (!this.failed && this.ready.length > 0) {
      this.dispatch(this.ready.splice(0, this.o.batchFrames));
    }
    await this.chain;
    if (!this.failed && this.speaking) this.finish();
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
    this.captureGate.reset();
    this.noiseFrameDbs = [];
    this.gateRejectFrames = 0;
    this.gateRejectQuietFrames = 0;
    this.gateRejectPeakWindowDb = -120;
    this.gateRejectFloorDb = null;
    void Promise.resolve(this.o.resetModel?.()).catch(() => undefined);
  }

  private clearMachine(): void {
    this.ring = [];
    this.ringMetrics = [];
    this.voicedRun = 0;
    this.speaking = false;
    this.buffer = [];
    this.voicedFrames = 0;
    this.quietFrames = 0;
    this.utteranceFrameDbs = [];
    this.utteranceWindowDbs = [];
    this.utterancePeakDb = -120;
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

  private step(frame: Float32Array, rawProb: number): void {
    const floorDb = this.o.captureFloorDb?.() ?? null;
    const gate = this.captureGate.update(framePower(frame), floorDb);
    const prob = gate.open ? rawProb : 0;
    const frameDb = powerToDb(framePower(frame));
    this.lastWindowDb = gate.windowDb;
    this.lastGateOpen = gate.open;
    this.updateGateReject(rawProb, gate.open, gate.windowDb, floorDb);

    if (!this.speaking && rawProb < this.o.startThreshold) {
      this.noiseFrameDbs.push(frameDb);
      if (this.noiseFrameDbs.length > 250) this.noiseFrameDbs.shift();
    }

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
      this.ringMetrics.push({
        frameDb,
        windowDb: gate.windowDb,
        prob: rawProb,
        gateOpen: gate.open,
      });
      const cap =
        Math.ceil((this.o.preRollMs + minSpeechMs) / FRAME_MS) +
        (floorDb === null ? 0 : this.captureGate.lagFrames);
      if (this.ring.length > cap) {
        this.ring.shift();
        this.ringMetrics.shift();
      }
      this.voicedRun = prob >= startThreshold ? this.voicedRun + 1 : 0;
      if (this.voicedRun * FRAME_MS >= minSpeechMs) {
        this.speaking = true;
        this.buffer = [...this.ring];
        const voicedRingMetrics = this.ringMetrics.filter(
          (metric) => metric.prob >= endThreshold && metric.gateOpen,
        );
        this.utteranceFrameDbs = voicedRingMetrics.map((metric) => metric.frameDb);
        this.utteranceWindowDbs = voicedRingMetrics.map((metric) => metric.windowDb);
        this.utterancePeakDb = Math.max(-120, ...this.utteranceFrameDbs);
        this.ring = [];
        this.ringMetrics = [];
        this.voicedFrames = this.voicedRun;
        this.quietFrames = 0;
        this.o.onSpeechStart?.(this.joinFrames(this.buffer));
        this.emitFrame(prob, rawProb);
      } else {
        this.emitFrame(prob, rawProb);
      }
      return;
    }

    this.buffer.push(frame);
    this.o.onSpeechFrame?.(frame);
    if (gate.open && rawProb >= endThreshold) this.utteranceWindowDbs.push(gate.windowDb);
    if (prob >= endThreshold) {
      this.voicedFrames++;
      this.quietFrames = 0;
      this.utteranceFrameDbs.push(frameDb);
      this.utterancePeakDb = Math.max(this.utterancePeakDb, frameDb);
    } else {
      this.quietFrames++;
    }
    this.emitFrame(prob, rawProb);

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

  private emitFrame(prob: number, rawProb: number): void {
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
      rawProb,
      rmsDb,
      windowDb: this.lastWindowDb,
      gateOpen: this.lastGateOpen,
    });
  }

  private finish(): void {
    const voicedMs = this.voicedFrames * FRAME_MS;
    const frames = this.buffer;
    const metrics = this.getUtteranceLevel(voicedMs);
    this.clearMachine();
    this.o.onUtteranceLevel?.(metrics);
    if (voicedMs < this.o.minUtteranceMs) {
      this.o.onMisfire?.();
      this.o.onFrame?.({
        state: 'idle',
        voicedMs: 0,
        quietMs: 0,
        prob: 0,
        rawProb: 0,
        rmsDb: -120,
        windowDb: this.lastWindowDb,
        gateOpen: this.lastGateOpen,
      });
      return;
    }
    const pcm = this.joinFrames(frames);
    this.o.onUtterance?.(pcm);
    this.o.onFrame?.({
      state: 'idle',
      voicedMs: 0,
      quietMs: 0,
      prob: 0,
      rawProb: 0,
      rmsDb: -120,
      windowDb: this.lastWindowDb,
      gateOpen: this.lastGateOpen,
    });
  }

  private updateGateReject(
    rawProb: number,
    gateOpen: boolean,
    windowDb: number,
    floorDb: number | null,
  ): void {
    if (gateOpen && this.gateRejectFrames > 0) {
      this.finishGateReject();
      return;
    }
    if (!gateOpen && rawProb >= this.o.startThreshold) {
      if (this.gateRejectFrames === 0) this.gateRejectFloorDb = floorDb;
      this.gateRejectFrames += 1;
      this.gateRejectQuietFrames = 0;
      this.gateRejectPeakWindowDb = Math.max(this.gateRejectPeakWindowDb, windowDb);
      return;
    }
    if (this.gateRejectFrames > 0) {
      this.gateRejectQuietFrames += 1;
      if (this.gateRejectQuietFrames >= 10) this.finishGateReject();
    }
  }

  private finishGateReject(): void {
    if (this.gateRejectFrames * FRAME_MS >= this.o.minSpeechMs) {
      this.o.onGateReject?.({
        durationMs: this.gateRejectFrames * FRAME_MS,
        peakWindowDb: this.gateRejectPeakWindowDb,
        floorDb: this.gateRejectFloorDb,
      });
    }
    this.gateRejectFrames = 0;
    this.gateRejectQuietFrames = 0;
    this.gateRejectPeakWindowDb = -120;
    this.gateRejectFloorDb = null;
  }

  private getUtteranceLevel(voicedMs: number): UtteranceLevelInfo {
    const medianDb = percentile(this.utteranceFrameDbs, 0.5);
    const noiseDb = percentile(this.noiseFrameDbs, 0.5);
    return {
      medianDb: Number.isFinite(medianDb) ? medianDb : -120,
      windowP10Db: percentile(this.utteranceWindowDbs, 0.1),
      windowMedianDb: percentile(this.utteranceWindowDbs, 0.5),
      peakDb: this.utterancePeakDb,
      noiseDb: Number.isFinite(noiseDb) ? noiseDb : -120,
      snrDb: Number.isFinite(medianDb) && Number.isFinite(noiseDb) ? medianDb - noiseDb : 0,
      voicedMs,
      floorDb: this.o.captureFloorDb?.() ?? null,
    };
  }

  private joinFrames(frames: readonly Float32Array[]): Float32Array {
    const pcm = new Float32Array(frames.length * FRAME_SAMPLES);
    frames.forEach((f, i) => pcm.set(f, i * FRAME_SAMPLES));
    return pcm;
  }
}
