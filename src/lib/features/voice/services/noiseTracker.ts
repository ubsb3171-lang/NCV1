export interface NoiseTrackerSnapshot {
  noiseDb: number;
  usable: boolean;
}

export class NoiseTracker {
  private noiseDb = -50;
  private usableStartedAt: number | null = null;
  private subWindowStartedAt: number | null = null;
  private subWindowSamples: number[] = [];
  private medians: number[] = [];
  private lastUpdateAt: number | null = null;

  observe(frameDb: number, now: number, speechProb: number | null, frozen: boolean): NoiseTrackerSnapshot {
    if (frozen || !Number.isFinite(frameDb) || frameDb < -100) {
      return this.snapshot(now);
    }

    if (this.subWindowStartedAt === null) {
      this.subWindowStartedAt = now;
      this.usableStartedAt = now;
      this.lastUpdateAt = now;
    }

    this.subWindowSamples.push(Math.max(-90, frameDb));

    while (now - this.subWindowStartedAt >= 1_000) {
      if (this.subWindowSamples.length > 0) {
        const ordered = [...this.subWindowSamples].sort((a, b) => a - b);
        const median = ordered[Math.floor(ordered.length / 2)];
        this.medians.push(median);
        if (this.medians.length > 5) this.medians.shift();
      }
      this.subWindowSamples = [];
      this.subWindowStartedAt += 1_000;
    }

    if (this.usableStartedAt !== null && now - this.usableStartedAt >= 1_500) {
      if (this.medians.length >= 2) {
        const target = Math.max(-90, Math.min(...this.medians));
        if (target < this.noiseDb) {
          this.noiseDb = target;
        } else if (target > this.noiseDb) {
          if (speechProb !== null && speechProb >= 0.5) {
            // Speech must not raise the learned room-noise estimate.
          } else {
            const elapsed = this.lastUpdateAt === null ? 0 : Math.max(0, now - this.lastUpdateAt);
            const rateDbPerSecond = speechProb === null ? 1 : 2;
            const riseDb = rateDbPerSecond * elapsed / 1_000;
            this.noiseDb = Math.min(target, this.noiseDb + riseDb);
          }
        }
      }
    }

    this.lastUpdateAt = now;
    return this.snapshot(now);
  }

  getNoiseDb(): number {
    return this.noiseDb;
  }

  hasUsableFrames(now: number): boolean {
    return this.usableStartedAt !== null && now - this.usableStartedAt >= 1_500;
  }

  reset(): void {
    this.noiseDb = -50;
    this.usableStartedAt = null;
    this.subWindowStartedAt = null;
    this.subWindowSamples = [];
    this.medians = [];
    this.lastUpdateAt = null;
  }

  private snapshot(now: number): NoiseTrackerSnapshot {
    return {
      noiseDb: this.noiseDb,
      usable: this.hasUsableFrames(now),
    };
  }
}
