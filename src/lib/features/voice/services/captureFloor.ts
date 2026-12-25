import { NoiseTracker } from './noiseTracker';

export interface CaptureFloorOptions {
  thresholdDb?: number;
  autoMode?: boolean;
  hysteresisDb?: number;
  holdMs?: number;
  preRollMs?: number;
  calibrationMs?: number;
  noiseMarginDb?: number;
  snrThresholdDb?: number;
  peakHoldMs?: number;
  agcEnabled?: boolean;
}

export interface CaptureFloorSnapshot {
  thresholdDb: number;
  noiseFloorDb: number;
  rmsDb: number;
  peakDb: number;
  snrDb: number;
  calibrated: boolean;
  eligible: boolean;
  gateOpen: boolean;
  holdRemainingMs: number;
}

export function rmsDbFromSamples(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  if (!samples.length) return -120;
  const rms = Math.sqrt(sum / samples.length);
  return rms > 0 ? 20 * Math.log10(rms) : -120;
}

export function percentileDb(values: readonly number[], percentile: number): number {
  if (!values.length) return -120;
  const ordered = [...values].sort((a, b) => a - b);
  const bounded = Math.min(1, Math.max(0, percentile));
  const index = bounded === 1 ? ordered.length - 1 : Math.floor((ordered.length - 1) * bounded);
  return ordered[index];
}

export class CaptureFloor {
  private thresholdDb: number;
  private readonly autoModeInitial: boolean;
  private autoMode: boolean;
  private readonly hysteresisDb: number;
  private readonly holdMs: number;
  private readonly preRollMs: number;
  private readonly calibrationMs: number;
  private readonly noiseMarginDb: number;
  private readonly snrThresholdDb: number;
  private readonly peakHoldMs: number;

  private noiseFloorDb = -120;
  private rmsDb = -120;
  private peakDb = -120;
  private peakAt = 0;
  private gateOpen = false;
  private holdUntil = 0;
  private calibrated = false;
  private calibrationStartedAt = 0;
  private noiseSamples: number[] = [];
  private voicedSamples: number[] = [];
  private agcEnabled: boolean;
  private microphoneDeviceId: string | null = null;
  private readonly noiseTracker = new NoiseTracker();
  private rangeFloorDb: number | null = null;
  private frozen = false;
  private effectiveThresholdDb = -50;
  private effectiveThresholdAt = 0;
  private effectiveFloorReady = false;

  constructor(options: CaptureFloorOptions = {}) {
    this.thresholdDb = options.thresholdDb ?? -50;
    this.autoModeInitial = options.autoMode ?? true;
    this.autoMode = this.autoModeInitial;
    this.hysteresisDb = options.hysteresisDb ?? 3;
    this.holdMs = options.holdMs ?? 180;
    this.preRollMs = options.preRollMs ?? 240;
    this.calibrationMs = options.calibrationMs ?? 1_200;
    this.noiseMarginDb = options.noiseMarginDb ?? 8;
    this.snrThresholdDb = options.snrThresholdDb ?? 6;
    this.peakHoldMs = options.peakHoldMs ?? 900;
    this.agcEnabled = options.agcEnabled ?? true;
  }

  step(
    rmsDb: number,
    now = performance.now(),
    voicedProbability: number | null = 1,
  ): CaptureFloorSnapshot {
    const safeRms = Number.isFinite(rmsDb) ? rmsDb : -120;
    const probability = voicedProbability ?? 0;
    this.rmsDb = safeRms;
    this.noiseTracker.observe(safeRms, now, voicedProbability, this.frozen);
    if (this.noiseTracker.hasUsableFrames(now)) this.effectiveFloorReady = true;
    this.updateEffectiveThreshold(now);

    if (safeRms > this.peakDb) {
      this.peakDb = safeRms;
      this.peakAt = now;
    } else if (now - this.peakAt >= this.peakHoldMs) {
      this.peakDb = safeRms;
      this.peakAt = now;
    }

    if (!this.calibrationStartedAt) this.calibrationStartedAt = now;
    const inCalibration = now - this.calibrationStartedAt < this.calibrationMs;

    if (probability < 0.5 || !this.gateOpen) {
      this.noiseSamples.push(safeRms);
      if (this.noiseSamples.length > 300) this.noiseSamples.shift();
      if (this.noiseSamples.length >= 8) {
        const percentile = percentileDb(this.noiseSamples, 0.1);
        this.noiseFloorDb =
          this.noiseFloorDb === -120 ? percentile : this.noiseFloorDb * 0.9 + percentile * 0.1;
      }
    }

    if (!this.calibrated && !inCalibration) this.calibrated = true;

    if (probability >= 0.5) this.voicedSamples.push(safeRms);
    if (this.voicedSamples.length > 300) this.voicedSamples.shift();

    const enterDb = this.effectiveThresholdDb;
    const leaveDb = this.effectiveThresholdDb - this.hysteresisDb;
    const snrDb = safeRms - this.noiseFloorDb;
    const above = safeRms >= enterDb && snrDb >= this.snrThresholdDb;

    if (above) {
      this.gateOpen = true;
      this.holdUntil = now + this.holdMs;
    } else if (this.gateOpen && now < this.holdUntil) {
      this.gateOpen = true;
    } else if (safeRms < leaveDb || this.noiseFloorDb === -120) {
      this.gateOpen = false;
    }

    return this.getSnapshot(now);
  }

  observe(
    rmsDb: number,
    now = performance.now(),
    voicedProbability: number | null = 1,
  ): CaptureFloorSnapshot {
    return this.step(rmsDb, now, voicedProbability);
  }

  observeFrame(
    samples: ArrayLike<number>,
    now = performance.now(),
    voicedProbability: number | null = 1,
  ): CaptureFloorSnapshot {
    return this.step(rmsDbFromSamples(samples), now, voicedProbability);
  }

  isAboveFloor(
    rmsDb: number,
    now = performance.now(),
    voicedProbability: number | null = 1,
  ): boolean {
    return this.step(rmsDb, now, voicedProbability).eligible;
  }

  processFrame(
    rmsDb: number,
    now = performance.now(),
    voicedProbability: number | null = 1,
  ): CaptureFloorSnapshot {
    return this.step(rmsDb, now, voicedProbability);
  }

  setThresholdDb(db: number): void {
    if (!Number.isFinite(db)) return;
    this.thresholdDb = Math.min(0, Math.max(-120, db));
    if (!this.autoMode && this.rangeFloorDb === null) this.applyConfiguredThreshold();
  }

  setManualThresholdDb(db: number): void {
    this.autoMode = false;
    this.setThresholdDb(db);
  }

  setAutoMode(enabled: boolean): void {
    if (this.autoMode === enabled) return;
    this.autoMode = enabled;
    this.resetCalibration();
  }

  setRangeFloorDb(db: number | null): void {
    this.rangeFloorDb = db === null ? null : Math.min(-10, Math.max(-70, db));
    if (!this.autoMode) this.applyConfiguredThreshold();
  }

  setFrozen(enabled: boolean): void {
    this.frozen = enabled;
  }

  getEffectiveThresholdDb(): number {
    return this.effectiveThresholdDb;
  }

  getNoiseDb(): number {
    return this.noiseTracker.getNoiseDb();
  }

  setAgcEnabled(enabled: boolean): void {
    if (this.agcEnabled !== enabled) this.resetCalibration();
    this.agcEnabled = enabled;
  }

  setMicrophoneConfig(deviceId: string | null, agcEnabled: boolean): void {
    if (this.microphoneDeviceId !== deviceId) this.resetCalibration();
    this.microphoneDeviceId = deviceId;
    this.setAgcEnabled(agcEnabled);
  }

  autoCalibrate(): void {
    this.resetCalibration();
  }

  resetCalibration(): void {
    this.calibrated = false;
    this.calibrationStartedAt = 0;
    this.noiseSamples = [];
    this.voicedSamples = [];
    this.noiseFloorDb = -120;
    this.noiseTracker.reset();
    this.effectiveThresholdDb = -50;
    this.effectiveThresholdAt = 0;
    this.effectiveFloorReady = false;
    if (!this.autoMode) this.applyConfiguredThreshold();
  }

  reset(): void {
    this.rmsDb = -120;
    this.peakDb = -120;
    this.peakAt = 0;
    this.gateOpen = false;
    this.holdUntil = 0;
    this.resetCalibration();
  }

  getThresholdDb(): number {
    return this.effectiveThresholdDb;
  }

  getVoicedMedianDb(): number {
    return percentileDb(this.voicedSamples, 0.5);
  }

  getVoicedP10Db(): number {
    return percentileDb(this.voicedSamples, 0.1);
  }

  getSnapshot(now = performance.now()): CaptureFloorSnapshot {
    const holdRemainingMs = this.gateOpen ? Math.max(0, this.holdUntil - now) : 0;
    const noiseFloorDb = this.noiseTracker.getNoiseDb();
    return {
      thresholdDb: this.effectiveThresholdDb,
      noiseFloorDb,
      rmsDb: this.rmsDb,
      peakDb: this.peakDb,
      snrDb: this.rmsDb - this.noiseFloorDb,
      calibrated: this.calibrated,
      eligible: this.gateOpen,
      gateOpen: this.gateOpen,
      holdRemainingMs,
    };
  }

  getPreRollMs(): number {
    return this.preRollMs;
  }

  private updateEffectiveThreshold(now: number): void {
    if (!this.autoMode) {
      const targetDb =
        this.rangeFloorDb === null
          ? this.thresholdDb
          : this.effectiveFloorReady
            ? Math.max(this.rangeFloorDb, this.noiseTracker.getNoiseDb() + this.noiseMarginDb)
            : this.rangeFloorDb;
      this.effectiveThresholdDb = Math.min(-10, Math.max(-70, targetDb));
      this.effectiveThresholdAt = now;
      return;
    }

    if (!this.effectiveFloorReady) {
      this.effectiveThresholdDb = -50;
      this.effectiveThresholdAt = now;
      return;
    }

    const noiseDb = this.noiseTracker.getNoiseDb();
    let targetDb: number;
    if (this.autoMode) {
      targetDb = noiseDb + this.noiseMarginDb;
    } else if (this.rangeFloorDb !== null) {
      targetDb = Math.max(this.rangeFloorDb, noiseDb + this.noiseMarginDb);
    } else {
      targetDb = this.thresholdDb;
    }
    targetDb = Math.min(-10, Math.max(-70, targetDb));

    if (Math.abs(targetDb - this.effectiveThresholdDb) < 1) {
      this.effectiveThresholdAt = now;
      return;
    }

    if (this.effectiveThresholdAt === 0) {
      this.effectiveThresholdDb = targetDb;
      this.effectiveThresholdAt = now;
      return;
    }

    const elapsedSeconds = Math.max(0, (now - this.effectiveThresholdAt) / 1_000);
    const limitDb = targetDb > this.effectiveThresholdDb ? 3 * elapsedSeconds : 6 * elapsedSeconds;
    const nextDb =
      targetDb > this.effectiveThresholdDb
        ? Math.min(targetDb, this.effectiveThresholdDb + limitDb)
        : Math.max(targetDb, this.effectiveThresholdDb - limitDb);
    this.effectiveThresholdDb = nextDb;
    this.effectiveThresholdAt = now;
  }

  private applyConfiguredThreshold(): void {
    const targetDb =
      this.rangeFloorDb === null
        ? this.thresholdDb
        : this.effectiveFloorReady
          ? Math.max(this.rangeFloorDb, this.noiseTracker.getNoiseDb() + this.noiseMarginDb)
          : this.rangeFloorDb;
    this.effectiveThresholdDb = Math.min(-10, Math.max(-70, targetDb));
    this.effectiveThresholdAt = performance.now();
  }
}
