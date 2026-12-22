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

export function shouldFinishShadowCapture(shadowOpen: boolean, smartCapturing = false): boolean {
  return shadowOpen || smartCapturing;
}

export function mergeTranscripts(first: string, second: string): string {
  const a = first.trim();
  const b = second.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

/** Trim trailing silence, keeping about 200 ms at the end without padding short utterances. */
export function trimTrailingSilence(
  pcm: Float32Array,
  sampleRate: number,
  keepMs = 200,
  threshold = 0.01,
): Float32Array {
  let lastSpeech = -1;
  for (let i = pcm.length - 1; i >= 0; i--) {
    if (Math.abs(pcm[i]) > threshold) {
      lastSpeech = i;
      break;
    }
  }
  if (lastSpeech < 0) return new Float32Array(0);

  const keepSamples = Math.round((keepMs / 1000) * sampleRate);
  const end = lastSpeech + 1 + keepSamples;
  return end < pcm.length ? pcm.slice(0, end) : pcm;
}

/** Joins two utterances with a short silent gap. Returns null when the result would exceed maxSeconds. */
export function concatPcm(
  first: Float32Array,
  second: Float32Array,
  sampleRate: number,
  gapMs = 150,
  maxSeconds = 18,
): Float32Array | null {
  first = trimTrailingSilence(first, sampleRate);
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

export interface SpokenAnswer {
  text: string;
  at: number;
}

function normalise(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function bigrams(text: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < text.length - 1; i++) out.add(text.slice(i, i + 2));
  return out;
}

export function isTranscriptEcho(
  transcript: string,
  answers: readonly SpokenAnswer[],
  now: number,
  echoWindowMs = 3_000,
): boolean {
  const text = normalise(transcript);
  if (text.length < 8) return false;
  for (const answer of answers) {
    if (now - answer.at > echoWindowMs) continue;
    const target = normalise(answer.text);
    if (target.length < 8) continue;
    const left = bigrams(text);
    const right = bigrams(target);
    let overlap = 0;
    for (const gram of left) if (right.has(gram)) overlap++;
    const dice = (2 * overlap) / (left.size + right.size);
    if (dice >= 0.75) return true;
  }
  return false;
}

/** Smart mode: compare against every sentence Nova has spoken in the current answer. */
export function isTranscriptEchoAgainstAnswer(
  transcript: string,
  answerText: string,
  minimumLength = 12,
): boolean {
  const text = normalise(transcript);
  const target = normalise(answerText);
  if (text.length < minimumLength || target.length < minimumLength) return false;
  const left = bigrams(text);
  const right = bigrams(target);
  let overlap = 0;
  for (const gram of left) if (right.has(gram)) overlap++;
  return (2 * overlap) / (left.size + right.size) >= 0.75;
}
