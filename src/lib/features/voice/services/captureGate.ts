export const CAPTURE_GATE_LAG_FRAMES = 4;
const CAPTURE_GATE_CLOSE_FRAMES = 10;

export interface CaptureGateUpdate {
  open: boolean;
  windowDb: number;
}

export interface CaptureCalibrationResult {
  ok: boolean;
  floorDb?: number;
  ambientDb?: number;
  voicedP10Db?: number;
  voicedMedianDb?: number;
  reason?: 'no-speech' | 'too-noisy';
}

export function framePower(frame: ArrayLike<number>): number {
  if (frame.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < frame.length; i += 1) sum += frame[i] * frame[i];
  return sum / frame.length;
}

export function powerToDb(power: number): number {
  if (!Number.isFinite(power) || power <= 0) return -120;
  return 10 * Math.log10(power);
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return Number.NaN;
  const position = Math.min(1, Math.max(0, p)) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

export class CaptureGate {
  readonly lagFrames = CAPTURE_GATE_LAG_FRAMES;
  private readonly powers: number[] = [];
  private belowFloorFrames = 0;
  private open = false;

  update(inputPower: number, floorDb: number | null): CaptureGateUpdate {
    const power = Number.isFinite(inputPower) ? Math.max(0, inputPower) : 0;
    this.powers.push(power);
    if (this.powers.length > this.lagFrames) this.powers.shift();
    const meanPower = this.powers.reduce((sum, item) => sum + item, 0) / this.powers.length;
    const windowDb = powerToDb(meanPower);

    if (floorDb === null || !Number.isFinite(floorDb)) {
      this.open = true;
      this.belowFloorFrames = 0;
      return { open: true, windowDb };
    }

    if (!this.open) {
      if (windowDb >= floorDb) {
        this.open = true;
        this.belowFloorFrames = 0;
      }
    } else if (windowDb < floorDb - 3) {
      this.belowFloorFrames += 1;
      if (this.belowFloorFrames >= CAPTURE_GATE_CLOSE_FRAMES) {
        this.open = false;
        this.belowFloorFrames = 0;
      }
    } else {
      this.belowFloorFrames = 0;
    }

    return { open: this.open, windowDb };
  }

  reset(): void {
    this.powers.length = 0;
    this.belowFloorFrames = 0;
    this.open = false;
  }
}

export function computeFloorFromCalibration(
  ambientWindowsDb: readonly number[],
  speechWindowsDb: readonly number[],
): CaptureCalibrationResult {
  const ambient = percentile(ambientWindowsDb, 0.5);
  if (!Number.isFinite(ambient)) return { ok: false, reason: 'no-speech' };

  const voiced = speechWindowsDb.filter(
    (windowDb) => Number.isFinite(windowDb) && windowDb >= ambient + 10,
  );
  if (voiced.length < 25) return { ok: false, reason: 'no-speech' };

  const voicedP10Db = percentile(voiced, 0.1);
  const voicedMedianDb = percentile(voiced, 0.5);
  const requestedFloor = voicedP10Db - 3;
  const minimumFloor = ambient + 9;
  const tooNoisy = requestedFloor < minimumFloor;
  const boundedFloor = Math.min(-10, Math.max(-70, tooNoisy ? minimumFloor : requestedFloor));
  const floorDb = Math.round(boundedFloor);

  return {
    ok: true,
    floorDb,
    ambientDb: ambient,
    voicedP10Db,
    voicedMedianDb,
    reason: tooNoisy ? 'too-noisy' : undefined,
  };
}
