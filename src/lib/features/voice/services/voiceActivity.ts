export interface VoiceActivityOptions {
  threshold?: number;
  silenceMs?: number;
  minSpeechMs?: number;
  maxUtteranceMs?: number;
  preRollMs?: number;
}

export class VoiceActivityDetector {
  private threshold: number;
  private readonly silenceSamples: number;
  private readonly minSpeechSamples: number;
  private readonly maxUtteranceSamples: number;
  private readonly preRollSamples: number;
  private preRoll: Float32Array[] = [];
  private preRollLength = 0;
  private frames: Float32Array[] = [];
  private frameLength = 0;
  private speechLength = 0;
  private quietLength = 0;

  constructor(
    private readonly sampleRate: number,
    options: VoiceActivityOptions = {},
  ) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new Error('Sample rate must be a positive number');
    }

    this.threshold = options.threshold ?? 0.018;
    this.silenceSamples = Math.round(((options.silenceMs ?? 800) / 1000) * sampleRate);
    this.minSpeechSamples = Math.round(((options.minSpeechMs ?? 240) / 1000) * sampleRate);
    this.maxUtteranceSamples = Math.round(((options.maxUtteranceMs ?? 18_000) / 1000) * sampleRate);
    this.preRollSamples = Math.round(((options.preRollMs ?? 240) / 1000) * sampleRate);
  }

  push(frame: Float32Array): Float32Array | null {
    if (frame.length === 0) return null;

    const copy = new Float32Array(frame);
    const rms = this.rms(copy);

    if (this.frames.length === 0) {
      if (rms < this.threshold) {
        this.remember(copy);
        return null;
      }

      this.frames = [...this.preRoll, copy];
      this.frameLength = this.preRollLength + copy.length;
      this.preRoll = [];
      this.preRollLength = 0;
      this.speechLength = copy.length;
    } else {
      this.frames.push(copy);
      this.frameLength += copy.length;
      if (rms >= this.threshold) {
        this.speechLength += copy.length;
        this.quietLength = 0;
      } else {
        this.quietLength += copy.length;
      }
    }

    if (this.frameLength >= this.maxUtteranceSamples || this.quietLength >= this.silenceSamples) {
      return this.finish();
    }
    return null;
  }

  reset(): void {
    this.preRoll = [];
    this.preRollLength = 0;
    this.frames = [];
    this.frameLength = 0;
    this.speechLength = 0;
    this.quietLength = 0;
  }

  setThresholdDb(db: number): void {
    if (!Number.isFinite(db)) return;
    const bounded = Math.min(0, Math.max(-120, db));
    this.threshold = 10 ** (bounded / 20);
  }

  private remember(frame: Float32Array): void {
    if (this.preRollSamples === 0) return;
    this.preRoll.push(frame);
    this.preRollLength += frame.length;
    while (this.preRollLength > this.preRollSamples && this.preRoll.length > 0) {
      this.preRollLength -= this.preRoll.shift()!.length;
    }
  }

  private finish(): Float32Array | null {
    const result =
      this.speechLength >= this.minSpeechSamples ? this.concatenate(this.frames, this.frameLength) : null;
    this.reset();
    return result;
  }

  private rms(samples: Float32Array): number {
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    return Math.sqrt(sum / samples.length);
  }

  private concatenate(frames: Float32Array[], length: number): Float32Array {
    const samples = new Float32Array(length);
    let offset = 0;
    for (const frame of frames) {
      samples.set(frame, offset);
      offset += frame.length;
    }
    return samples;
  }
}
