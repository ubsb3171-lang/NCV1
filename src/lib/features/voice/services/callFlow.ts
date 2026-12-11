/**
 * callFlow.ts — small pure helpers for the phone call flow (Phase 4/5). No DOM, no Svelte.
 */

export type CallPhase =
  'idle' | 'connecting' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'error';

/** What to do when new speech starts while a previous utterance is still being processed. */
export type SpeechStartAction = 'ignore' | 'merge-audio' | 'merge-text';

export function actionOnSpeechStart(phase: CallPhase): SpeechStartAction {
  if (phase === 'transcribing') return 'merge-audio'; // cancel STT, send both utterances as one audio
  if (phase === 'thinking') return 'merge-text'; // cancel Gemini, send both transcripts as one message
  return 'ignore';
}

/** Whether the detector should be fed audio in this phase. */
export function shouldFeedVad(phase: CallPhase, bargeIn: boolean): boolean {
  return (
    phase === 'listening' ||
    phase === 'transcribing' ||
    phase === 'thinking' ||
    (phase === 'speaking' && bargeIn)
  );
}

export function mergeTranscripts(first: string, second: string): string {
  const a = first.trim();
  const b = second.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

/** Joins two utterances with a short silent gap. Returns null when the result would exceed maxSeconds. */
export function concatPcm(
  first: Float32Array,
  second: Float32Array,
  sampleRate: number,
  gapMs = 150,
  maxSeconds = 18,
): Float32Array | null {
  const gap = Math.round((gapMs / 1000) * sampleRate);
  const total = first.length + gap + second.length;
  if (total > maxSeconds * sampleRate) return null;
  const out = new Float32Array(total);
  out.set(first, 0);
  out.set(second, first.length + gap);
  return out;
}

/** The part of Nova's answer the user actually heard: every sentence that started playing. */
export function heardText(startedSentences: readonly string[]): string {
  return startedSentences.join('').trim();
}
