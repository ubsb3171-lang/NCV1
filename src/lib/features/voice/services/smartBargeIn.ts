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

  endpoint(): void {
    if (this.state === 'shadow-capturing') this.state = 'deciding';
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
