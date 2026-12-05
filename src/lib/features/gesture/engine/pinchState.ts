import { GESTURE_CONFIG } from '../config/gestureConfig';

export interface PinchStateConfig {
  startThreshold: number;
  releaseThreshold: number;
  releaseLatchThreshold: number;
  releaseDebounceMs: number;
}

export class PinchState {
  private pinchingFinger: 'index' | 'middle' | null = null;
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
  ): 'index' | 'middle' | null {
    if (this.pinchingFinger) {
      const activeDistance = this.pinchingFinger === 'index' ? indexDistance : middleDistance;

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
      indexDistance > this.config.releaseThreshold
    ) {
      this.pinchingFinger = 'middle';
    } else if (indexDistance < this.config.startThreshold) {
      this.pinchingFinger = 'index';
    }

    return this.pinchingFinger;
  }

  reset(): void {
    this.pinchingFinger = null;
    this.releaseStartedAt = null;
  }
}
