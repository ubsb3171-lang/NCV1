export type SmartBargeState =
  | 'speaking'
  | 'candidate'
  | 'shadow-capturing'
  | 'deciding'
  | 'interrupt'
  | 'absorb'
  | 'passthrough';

export interface SmartBargeOptions {
  confirmMs?: number;
  mergeMs?: number;
  maxStreams?: number;
}

const FRAME_MS = 32;

export class SmartBargeIn {
  private state: SmartBargeState = 'speaking';
  private candidateMs = 0;
  private streams = 0;
  private lastEndedAt = -Infinity;
  private cooldownUntil = -Infinity;
  private readonly confirmMs: number;
  private readonly mergeMs: number;
  private readonly maxStreams: number;

  constructor(options: SmartBargeOptions = {}) {
    this.confirmMs = options.confirmMs ?? 280;
    this.mergeMs = options.mergeMs ?? 1_500;
    this.maxStreams = options.maxStreams ?? 3;
  }

  getState(): SmartBargeState {
    return this.state;
  }

  candidate(voicedMs: number, now: number): boolean {
    if (now < this.cooldownUntil) return false;
    if (this.state === 'speaking') {
      this.state = 'candidate';
    }

    this.candidateMs = voicedMs;
    if (now - this.lastEndedAt <= this.mergeMs) this.candidateMs = voicedMs;
    if (this.candidateMs < this.confirmMs || this.streams >= this.maxStreams) return false;
    this.streams++;
    this.state = 'shadow-capturing';
    return true;
  }

  candidateFrame(aboveFloor: boolean, now: number): boolean {
    if (now < this.cooldownUntil) return false;
    if (this.state === 'deciding' && now - this.lastEndedAt <= this.mergeMs) {
      this.state = 'candidate';
      this.candidateMs = 0;
    } else if (
      this.state === 'speaking' ||
      this.state === 'interrupt' ||
      this.state === 'absorb' ||
      this.state === 'passthrough'
    ) {
      this.state = 'candidate';
      this.candidateMs = 0;
    }
    if (this.state !== 'candidate') return false;
    if (aboveFloor) this.candidateMs += FRAME_MS;
    else this.candidateMs = Math.max(0, this.candidateMs - FRAME_MS);
    if (this.candidateMs < this.confirmMs || this.streams >= this.maxStreams) return false;
    this.streams++;
    this.state = 'shadow-capturing';
    return true;
  }

  endpoint(now = performance.now()): void {
    if (this.state === 'shadow-capturing') {
      this.state = 'deciding';
      this.lastEndedAt = now;
    }
  }

  isMerging(now: number): boolean {
    return this.state === 'deciding' && now - this.lastEndedAt <= this.mergeMs;
  }

  decide(outcome: 'interrupt' | 'absorb' | 'passthrough', now = performance.now()): void {
    this.state = outcome;
    this.lastEndedAt = now;
    if (outcome === 'absorb') this.cooldownUntil = now + 2_000;
  }

  resetTurn(): void {
    this.state = 'speaking';
    this.candidateMs = 0;
    this.streams = 0;
    this.lastEndedAt = -Infinity;
    this.cooldownUntil = -Infinity;
  }

  reset(): void {
    this.resetTurn();
  }
}
