/**
 * One Euro Filter – Adaptive low-pass filter for noisy signals.
 *
 * Based on: Casiez, Roussel, Vogel (2012) "1€ Filter"
 *
 * This implementation is tuned for cursor smoothing from
 * hand landmarks. It adapts the cutoff frequency dynamically
 * based on signal speed to reduce jitter without adding
 * noticeable lag during fast movements.
 */

export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private prevX: number | null = null;
  private prevDx: number | null = null;
  private prevTime: number | null = null;

  /**
   * @param minCutoff Minimum cutoff frequency (Hz). Lower = smoother.
   * @param beta Speed coefficient. Higher = more responsive to fast movement.
   * @param dCutoff Derivative cutoff frequency (Hz).
   */
  constructor(minCutoff: number, beta: number, dCutoff: number) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  /**
   * Apply the filter to a single value.
   *
   * @param value Current raw value
   * @param timestamp Timestamp in milliseconds (monotonic)
   * @returns Filtered value
   */
  filter(value: number, timestamp: number): number {
    if (this.prevX === null || this.prevTime === null) {
      // First call – initialize
      this.prevX = value;
      this.prevTime = timestamp;
      this.prevDx = 0;
      return value;
    }

    const dt = (timestamp - this.prevTime) / 1000; // seconds
    if (dt <= 0) {
      // Avoid division by zero or negative dt
      return this.prevX;
    }

    // 1. Compute derivative
    const dx = (value - this.prevX) / dt;
    // 2. Filter derivative
    const edx = this.exponentialSmoothing(dx, this.prevDx ?? dx, dt, this.dCutoff);
    // 3. Compute adaptive cutoff
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    // 4. Filter the value
    const filtered = this.exponentialSmoothing(value, this.prevX, dt, cutoff);

    // Store for next iteration
    this.prevX = filtered;
    this.prevDx = edx;
    this.prevTime = timestamp;

    return filtered;
  }

  /**
   * Applies exponential smoothing for a single step.
   */
  private exponentialSmoothing(
    current: number,
    previous: number,
    dt: number,
    cutoff: number,
  ): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    const alpha = 1 / (1 + tau / dt);
    return previous + alpha * (current - previous);
  }

  /**
   * Reset filter state (e.g., when hand tracking is lost).
   */
  reset(): void {
    this.prevX = null;
    this.prevDx = null;
    this.prevTime = null;
  }
}
