/**
 * callFlow.ts — small pure helpers for the phone call flow (Phase 4/5). No DOM, no Svelte.
 */

export type CallPhase =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'transcribing'
  | 'classifying'
  | 'thinking'
  | 'speaking'
  | 'error';

/** What to do when new speech starts while a previous utterance is still being processed. */
export type SpeechStartAction = 'ignore' | 'merge-audio' | 'merge-text';

export function actionOnSpeechStart(phase: CallPhase): SpeechStartAction {
  if (phase === 'transcribing' || phase === 'classifying') return 'merge-audio'; // cancel STT/classification and send both utterances as one audio
  if (phase === 'thinking') return 'merge-text'; // cancel Gemini, send both transcripts as one message
  return 'ignore';
}

/** Whether the detector should be fed audio in this phase. */
export function shouldFeedVad(phase: CallPhase, bargeIn: boolean): boolean {
  return (
    phase === 'listening' ||
    phase === 'transcribing' ||
    phase === 'classifying' ||
    phase === 'thinking' ||
    (phase === 'speaking' && bargeIn)
  );
}

export function shouldFinishShadowCapture(shadowOpen: boolean, smartCapturing = false): boolean {
  return shadowOpen || smartCapturing;
}

const NON_SPEECH_MARKERS = /^(?:\[[^\]]{1,24}\]|\([^)]{1,24}\)|<[^>]{1,24}>|\.{2,}|…+|,+|။+)$/u;

export function cleanSttTranscript(text: string): string {
  const normalized = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!normalized || NON_SPEECH_MARKERS.test(normalized)) return '';
  return normalized
    .replace(
      /(?:^|\s)(?:\[(?:silence|noise|inaudible|music|blank_audio)\]|\((?:silence|noise|inaudible)\))(?=\s|$)/giu,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function isMeaningfulTranscript(text: string): boolean {
  const clean = cleanSttTranscript(text);
  return clean.length > 0 && /[\p{L}\p{N}]/u.test(clean);
}

export function mergeTranscripts(first: string, second: string): string {
  const a = cleanSttTranscript(first);
  const b = cleanSttTranscript(second);
  if (!a) return b;
  if (!b) return a;
  const normA = a.normalize('NFKC').toLowerCase();
  const normB = b.normalize('NFKC').toLowerCase();
  if (normA === normB) return a;
  if (normB.startsWith(normA)) return b;
  if (normA.endsWith(normB)) return a;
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
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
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
    // `at` is when the sentence started playing; a long sentence is still audible well after that.
    const audibleMs = Math.min(15_000, answer.text.length * 100);
    if (now - answer.at > echoWindowMs + audibleMs) continue;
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
  sentences?: readonly string[],
): boolean {
  const text = normalise(transcript);
  if (text.length < 8) return false;
  if (sentences?.length) {
    for (const sentence of sentences) {
      const sTarget = normalise(sentence);
      if (sTarget.length < 8) continue;
      if (text.length >= minimumLength && sTarget.includes(text)) return true;
      const left = bigrams(text);
      const right = bigrams(sTarget);
      let overlap = 0;
      for (const gram of left) if (right.has(gram)) overlap++;
      if (left.size > 0 && right.size > 0 && (2 * overlap) / (left.size + right.size) >= 0.75) {
        return true;
      }
    }
  }
  const target = normalise(answerText);
  if (text.length < minimumLength || target.length < minimumLength) return false;
  if (target.includes(text)) return true;
  const left = bigrams(text);
  const right = bigrams(target);
  let overlap = 0;
  for (const gram of left) if (right.has(gram)) overlap++;
  if ((2 * overlap) / (left.size + right.size) >= 0.75) return true;
  return left.size >= 9 && overlap / left.size >= 0.8;
}
