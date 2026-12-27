/**
 * bargeInPolicy.ts — decides what to do when the user starts talking while Nova is speaking (Phase 4).
 *
 * Pure TypeScript. Fed one VAD frame at a time:
 *   speech starts      → 'duck'      (lower Nova's volume right away)
 *   speech lasts       → 'interrupt' (confirmed: stop Nova, abort the turn)
 *   speech was a blip  → 'unduck'    (cough / echo burst / noise: restore the volume)
 */
import type { VadFrameInfo } from './sileroVad';

/**
 * Smart barge-in listens to the interruption with a Live STT stream while Nova speaks, so it only
 * works with STT mode "live". With cloud/local STT the interruption would be dropped silently,
 * so those modes use Classic barge-in instead.
 */
export function effectiveBargeInMode(
  bargeInMode: 'classic' | 'smart',
  sttMode: string,
): 'classic' | 'smart' {
  return bargeInMode === 'smart' && sttMode === 'live' ? 'smart' : 'classic';
}

export type BargeInAction = 'none' | 'duck' | 'interrupt' | 'unduck';

export interface BargeInOptions {
  /** voiced ms needed to confirm a real interruption */
  confirmMs?: number;
  /** quiet ms after which an unconfirmed candidate is dropped */
  releaseQuietMs?: number;
}

export class BargeInPolicy {
  private ducked = false;
  private readonly confirmMs: number;
  private readonly releaseQuietMs: number;

  constructor(options: BargeInOptions = {}) {
    this.confirmMs = options.confirmMs ?? 400;
    this.releaseQuietMs = options.releaseQuietMs ?? 320;
  }

  /** `active` = Nova is currently speaking and barge-in is enabled. */
  step(info: VadFrameInfo, active: boolean): BargeInAction {
    if (!active) return this.release();
    if (!this.ducked) {
      if (info.state === 'speaking') {
        this.ducked = true;
        return 'duck';
      }
      return 'none';
    }
    if (info.voicedMs >= this.confirmMs) {
      this.ducked = false;
      return 'interrupt';
    }
    if (info.state === 'idle' || info.quietMs >= this.releaseQuietMs) return this.release();
    return 'none';
  }

  reset(): void {
    this.ducked = false;
  }

  private release(): BargeInAction {
    if (!this.ducked) return 'none';
    this.ducked = false;
    return 'unduck';
  }
}
