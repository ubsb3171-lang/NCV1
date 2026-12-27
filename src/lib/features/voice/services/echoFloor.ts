export interface EchoFloorOptions {
  marginDb?: number;
  absoluteMinDb?: number;
  windowMs?: number;
  initialCalibrationMs?: number;
  ttsCouplingDb?: number;
}

export function rmsDbFromAudioLevel(audioLevel: number): number {
  // audioLevel is a linear amplitude (0..1), i.e. 10 ** (rmsDb / 20).
  return audioLevel > 0 ? Math.max(-120, 20 * Math.log10(audioLevel)) : -120;
}

export class EchoFloor {
  private readonly marginDb: number;
  private readonly absoluteMinDb: number;
  private readonly windowMs: number;
  private readonly initialCalibrationMs: number;
  private readonly ttsCouplingDb: number;
  private floor = -120;
  private calibrated = false;
  private calibrationStart = 0;
  private samples: Array<{ rmsDb: number; at: number }> = [];

  constructor(options: EchoFloorOptions = {}) {
    this.marginDb = options.marginDb ?? 8;
    this.absoluteMinDb = options.absoluteMinDb ?? -45;
    this.windowMs = options.windowMs ?? 8_000;
    this.initialCalibrationMs = options.initialCalibrationMs ?? 400;
    this.ttsCouplingDb = options.ttsCouplingDb ?? 26;
  }

  startTurn(now: number, initialRmsDb: number): void {
    this.calibrationStart = now;
    this.calibrated = false;
    this.samples.push({ rmsDb: initialRmsDb, at: now });
    this.updateFloor(now);
  }

  observe(rmsDb: number, now: number, userCandidate: boolean, ttsOutputDb = -120): void {
    if (userCandidate) return;
    const referenceDb =
      ttsOutputDb > -60 ? Math.max(rmsDb, ttsOutputDb - this.ttsCouplingDb) : rmsDb;
    this.samples.push({ rmsDb: referenceDb, at: now });
    this.updateFloor(now);
  }

  isAboveFloor(rmsDb: number, now: number, ttsOutputDb = -120): boolean {
    void now;
    const aboveMinimum = rmsDb >= this.absoluteMinDb;
    const refGate = ttsOutputDb > -60 ? ttsOutputDb - this.ttsCouplingDb + this.marginDb : -120;
    if (!this.calibrated) {
      return aboveMinimum && rmsDb >= Math.max(this.absoluteMinDb + 18, refGate);
    }
    return aboveMinimum && rmsDb >= Math.max(this.floor + this.marginDb, refGate);
  }

  getFloorDb(): number {
    return this.floor;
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
