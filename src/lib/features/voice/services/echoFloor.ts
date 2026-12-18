export interface EchoFloorOptions {
  marginDb?: number;
  absoluteMinDb?: number;
  windowMs?: number;
  initialCalibrationMs?: number;
}

export function rmsDbFromAudioLevel(audioLevel: number): number {
  return audioLevel > 0 ? 20 * Math.log10(audioLevel / 10) : -120;
}

export class EchoFloor {
  private readonly marginDb: number;
  private readonly absoluteMinDb: number;
  private readonly windowMs: number;
  private readonly initialCalibrationMs: number;
  private floor = -120;
  private calibrated = false;
  private calibrationStart = 0;
  private samples: Array<{ rmsDb: number; at: number }> = [];

  constructor(options: EchoFloorOptions = {}) {
    this.marginDb = options.marginDb ?? 8;
    this.absoluteMinDb = options.absoluteMinDb ?? -45;
    this.windowMs = options.windowMs ?? 8_000;
    this.initialCalibrationMs = options.initialCalibrationMs ?? 400;
  }

  startTurn(now: number, initialRmsDb: number): void {
    this.calibrationStart = now;
    this.calibrated = false;
    this.samples.push({ rmsDb: initialRmsDb, at: now });
    this.updateFloor(now);
  }

  observe(rmsDb: number, now: number, userCandidate: boolean): void {
    if (userCandidate) return;
    this.samples.push({ rmsDb, at: now });
    this.updateFloor(now);
  }

  isAboveFloor(rmsDb: number, now: number): boolean {
    void now;
    const aboveMinimum = rmsDb >= this.absoluteMinDb;
    if (!this.calibrated) return aboveMinimum && rmsDb >= this.absoluteMinDb + 18;
    return aboveMinimum && rmsDb >= this.floor + this.marginDb;
  }

  reset(): void {
    this.floor = -120;
    this.calibrated = false;
    this.calibrationStart = 0;
    this.samples = [];
  }

  private updateFloor(now: number): void {
    const cutoff = now - this.windowMs;
    this.samples = this.samples.filter((item) => item.at >= cutoff);
    const values = this.samples.map((item) => item.rmsDb).sort((a, b) => a - b);
    const percentile = values[Math.floor((values.length - 1) * 0.9)] ?? this.floor;
    this.floor = this.floor * 0.8 + percentile * 0.2;
    if (now - this.calibrationStart >= this.initialCalibrationMs) this.calibrated = true;
  }
}
