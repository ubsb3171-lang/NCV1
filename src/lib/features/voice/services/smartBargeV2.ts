export type SmartBargeV2State =
  | 'idle'
  | 'nova-speaking'
  | 'user-speaking'
  | 'transcribing'
  | 'classifying'
  | 'answering'
  | 'ignoring'
  | 'restoring';

export interface SmartBargeV2Snapshot {
  state: SmartBargeV2State;
  turnId: number;
}

export interface SmartBargeV2Details extends SmartBargeV2Snapshot {
  pendingTurnIds: number[];
  ttsSessionId: number;
  lastAnsweredTurnId: number;
}

const MAX_PROCESSED_HISTORY = 128;

export class SmartBargeV2 {
  private state: SmartBargeV2State = 'idle';
  private nextTurnId = 0;
  private activeTurnId = 0;
  private activeTtsSessionId = 0;
  private lastAnsweredTurnId = 0;
  private pendingTurnIds = new Set<number>();
  private turnTargetTtsSessions = new Map<number, number>();
  private processedTurnIds = new Set<number>();
  private processedOrder: number[] = [];

  getSnapshot(): SmartBargeV2Snapshot {
    return { state: this.state, turnId: this.activeTurnId };
  }

  getDetails(): SmartBargeV2Details {
    return {
      state: this.state,
      turnId: this.activeTurnId,
      pendingTurnIds: [...this.pendingTurnIds],
      ttsSessionId: this.activeTtsSessionId,
      lastAnsweredTurnId: this.lastAnsweredTurnId,
    };
  }

  novaSpeaking(ttsSessionId?: number): void {
    if (ttsSessionId !== undefined) {
      this.activeTtsSessionId = ttsSessionId;
    }
    if (this.pendingTurnIds.size === 0) {
      this.state = 'nova-speaking';
      this.activeTurnId = 0;
    }
  }

  setTtsSession(ttsSessionId: number): void {
    this.activeTtsSessionId = ttsSessionId;
  }

  beginUserTurn(ttsSessionId = this.activeTtsSessionId): number {
    const turnId = ++this.nextTurnId;
    this.activeTurnId = turnId;
    this.state = 'user-speaking';
    this.pendingTurnIds.add(turnId);
    this.turnTargetTtsSessions.set(turnId, ttsSessionId);
    return turnId;
  }

  transcribing(turnId: number): boolean {
    return this.to(turnId, 'transcribing');
  }

  classifying(turnId: number): boolean {
    return this.to(turnId, 'classifying');
  }

  answering(turnId: number): boolean {
    if (!this.to(turnId, 'answering')) return false;
    this.lastAnsweredTurnId = Math.max(this.lastAnsweredTurnId, turnId);
    return true;
  }

  ignoring(turnId: number): boolean {
    return this.to(turnId, 'ignoring');
  }

  restoring(turnId: number): boolean {
    return this.to(turnId, 'restoring');
  }

  /**
   * Completes a turn and returns true if it was the latest active turn.
   * Always removes `turnId` from pending turns so older turns never block restoration.
   */
  complete(turnId: number): boolean {
    this.pendingTurnIds.delete(turnId);
    this.turnTargetTtsSessions.delete(turnId);
    if (!this.isCurrent(turnId)) return false;
    this.state = this.pendingTurnIds.size === 0 ? 'nova-speaking' : this.state;
    this.activeTurnId = 0;
    return true;
  }

  /** Removes a turn from pending tracking (used for stale or failed turns). */
  releaseTurn(turnId: number): void {
    this.pendingTurnIds.delete(turnId);
    this.turnTargetTtsSessions.delete(turnId);
    if (this.activeTurnId === turnId) {
      this.activeTurnId = 0;
      if (this.pendingTurnIds.size === 0 && this.state !== 'idle') {
        this.state = 'nova-speaking';
      }
    }
  }

  /** Marks a turn as finalized once so duplicate processing of the same turn is prevented. */
  markProcessed(turnId: number): boolean {
    if (turnId <= 0 || this.processedTurnIds.has(turnId)) return false;
    this.processedTurnIds.add(turnId);
    this.processedOrder.push(turnId);
    if (this.processedOrder.length > MAX_PROCESSED_HISTORY) {
      const oldest = this.processedOrder.shift();
      if (oldest !== undefined) this.processedTurnIds.delete(oldest);
    }
    return true;
  }

  /** True when `turnId` is the newest active turn. */
  isCurrent(turnId: number): boolean {
    return turnId > 0 && turnId === this.activeTurnId;
  }

  isPending(turnId: number): boolean {
    return this.pendingTurnIds.has(turnId);
  }

  isStale(turnId: number): boolean {
    return turnId <= 0 || turnId <= this.lastAnsweredTurnId || this.hasNewerPendingTurn(turnId);
  }

  hasNewerAnsweredTurn(turnId: number): boolean {
    return turnId <= this.lastAnsweredTurnId;
  }

  /** True when a newer turn than `turnId` is currently pending or active. */
  hasNewerPendingTurn(turnId: number): boolean {
    for (const pendingId of this.pendingTurnIds) {
      if (pendingId > turnId) return true;
    }
    return false;
  }

  /** Promotes an earlier queued ANSWER turn when no newer turn remains pending or answered. */
  promotePendingTurn(turnId: number, ttsSessionId = this.activeTtsSessionId): boolean {
    if (turnId <= 0 || turnId <= this.lastAnsweredTurnId || this.hasNewerPendingTurn(turnId)) {
      return false;
    }
    this.activeTurnId = turnId;
    this.pendingTurnIds.add(turnId);
    if (!this.turnTargetTtsSessions.has(turnId)) {
      this.turnTargetTtsSessions.set(turnId, ttsSessionId);
    }
    return true;
  }

  /** True when no other pending turn prevents restoring TTS volume after `turnId` finishes. */
  canRestoreVolume(turnId: number): boolean {
    for (const pendingId of this.pendingTurnIds) {
      if (pendingId !== turnId) return false;
    }
    return true;
  }

  targetTtsSession(turnId: number): number {
    return this.turnTargetTtsSessions.get(turnId) ?? this.activeTtsSessionId;
  }

  hasPendingTurns(): boolean {
    return this.pendingTurnIds.size > 0;
  }

  reset(): void {
    this.state = 'idle';
    this.nextTurnId = 0;
    this.activeTurnId = 0;
    this.activeTtsSessionId = 0;
    this.lastAnsweredTurnId = 0;
    this.pendingTurnIds.clear();
    this.turnTargetTtsSessions.clear();
    this.processedTurnIds.clear();
    this.processedOrder = [];
  }

  private to(turnId: number, state: SmartBargeV2State): boolean {
    if (!this.isCurrent(turnId)) return false;
    this.state = state;
    return true;
  }
}
