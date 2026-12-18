export interface EchoFloorOptions {
  marginDb?: number;
  absoluteMinDb?: number;
  windowMs?: number;
  initialCalibrationMs?: number;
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
    this.samples = [{ rmsDb: initialRmsDb, at: now }];
    this.floor = initialRmsDb;
  }

  observe(rmsDb: number, now: number, userCandidate: boolean): void {
    if (!userCandidate) {
      this.samples.push({ rmsDb, at: now });
      const cutoff = now - this.windowMs;
      this.samples = this.samples.filter((item) => item.at >= cutoff);
      const values = this.samples.map((item) => item.rmsDb).sort((a, b) => a - b);
      const index = Math.floor((values.length - 1) * 0.7);
      this.floor = values[index] ?? this.floor;
      if (now - this.calibrationStart >= this.initialCalibrationMs) this.calibrated = true;
    }
  }

  isAboveFloor(rmsDb: number, now: number): boolean {
    void now;
    const aboveMinimum = rmsDb >= this.absoluteMinDb;
    const aboveFloor = this.calibrated && rmsDb >= this.floor + this.marginDb;
    const farAboveMinimum = rmsDb >= this.absoluteMinDb + 18;
    return aboveMinimum && (aboveFloor || farAboveMinimum);
  }

  reset(): void {
    this.floor = -120;
    this.calibrated = false;
    this.calibrationStart = 0;
    this.samples = [];
  }
}
