export interface TtsDuckingOptions {
  duckGain?: number;
  rampMs?: number;
}

export class TtsDuckingController {
  private previousGain = 1;
  private active = false;
  private readonly duckGain: number;
  private readonly rampMs: number;

  constructor(options: TtsDuckingOptions = {}) {
    this.duckGain = options.duckGain ?? 0.85;
    this.rampMs = options.rampMs ?? 120;
  }

  duck(currentGain: number, setVolume: (gain: number, rampMs: number) => void): void {
    if (this.active) return;
    const safeGain = Number.isFinite(currentGain) && currentGain > 0 ? currentGain : 1;
    this.previousGain = safeGain;
    this.active = true;
    setVolume(this.duckGain, this.rampMs);
  }

  restore(setGain: (gain: number, rampMs: number) => void, allowRestore = true): boolean {
    if (!this.active || !allowRestore) return false;
    this.active = false;
    setGain(this.previousGain, this.rampMs);
    return true;
  }

  cancel(): void {
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }

  getPreviousGain(): number {
    return this.previousGain;
  }
}
