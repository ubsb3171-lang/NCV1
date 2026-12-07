import { GESTURE_CONFIG } from '../config/gestureConfig';

export interface PinchStateConfig {
  startThreshold: number;
  releaseThreshold: number;
  releaseLatchThreshold: number;
  releaseDebounceMs: number;
}

export class PinchState {
  private pinchingFinger: 'index' | 'middle' | 'ring' | null = null;
  private releaseStartedAt: number | null = null;
  private readonly config: PinchStateConfig;

  constructor(config: PinchStateConfig = GESTURE_CONFIG.pinch) {
    if (!(config.releaseLatchThreshold > config.startThreshold)) {
      throw new RangeError('PinchState releaseLatchThreshold must be greater than startThreshold');
    }
    if (config.releaseDebounceMs < 0) {
      throw new RangeError('PinchState releaseDebounceMs must not be negative');
    }

    this.config = config;
  }

  update(
    indexDistance: number,
    middleDistance: number,
    timestamp: number,
    ringDistance = 1,
  ): 'index' | 'middle' | 'ring' | null {
    if (this.pinchingFinger) {
      const activeDistance =
        this.pinchingFinger === 'index'
          ? indexDistance
          : this.pinchingFinger === 'middle'
            ? middleDistance
            : ringDistance;

      if (activeDistance <= this.config.releaseLatchThreshold) {
        this.releaseStartedAt = null;
        return this.pinchingFinger;
      }

      this.releaseStartedAt ??= timestamp;
      if (timestamp - this.releaseStartedAt >= this.config.releaseDebounceMs) {
        this.reset();
        return null;
      }

      return this.pinchingFinger;
    }

    if (
      middleDistance < this.config.startThreshold &&
      indexDistance > this.config.releaseThreshold &&
      ringDistance > this.config.releaseThreshold
    ) {
      this.pinchingFinger = 'middle';
    } else if (
      ringDistance < this.config.startThreshold &&
      indexDistance > this.config.releaseThreshold &&
      middleDistance > this.config.releaseThreshold
    ) {
      this.pinchingFinger = 'ring';
    } else if (
      indexDistance < this.config.startThreshold &&
      middleDistance > this.config.releaseThreshold &&
      ringDistance > this.config.releaseThreshold
    ) {
      this.pinchingFinger = 'index';
    }

    return this.pinchingFinger;
  }

  reset(): void {
    this.pinchingFinger = null;
    this.releaseStartedAt = null;
  }
}
