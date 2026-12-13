/**
 * directAudio.ts — one Gemini request per spoken turn.
 *
 * Instead of "audio → Gemini (speech-to-text) → text → Gemini (answer)" the recorded audio goes to
 * Gemini once, and the reply streams back as:
 *
 *   U: <what the user said>\n<spoken answer>
 *
 * The first line is split off as the transcript (for the screen and for history); the rest is the
 * answer and is streamed to text-to-speech as usual. If the request is slow or fails before any answer
 * text arrived, the caller falls back to local speech-to-text + the normal text request.
 */
import { pcmToWavBase64 } from './cloudStt';
import { count } from './callMetrics';

/** Longest we wait for the first streamed text before giving up and using the fallback path. */
export const FIRST_TOKEN_TIMEOUT_MS = 8000;
/** After this many direct-audio failures in a row, stop trying direct audio for the rest of the call. */
export const MAX_CONSECUTIVE_FAILURES = 2;
/** Audio longer than this is not sent inline (request size / latency). */
export const MAX_DIRECT_SECONDS = 18;

export const DIRECT_AUDIO_PROMPT_SUFFIX =
  ' The user message is an audio recording of what the user just said. ' +
  'Start your reply with one line in exactly this form: "U: " followed by a word-for-word transcript of the audio, ' +
  'in the language spoken (Burmese in Burmese script). Then a line break, then your spoken reply. ' +
  'If the audio is silent or unintelligible, write "U: ?" and ask the user to repeat. ' +
  'Never mention this format.';

const HEAD_LIMIT = 600;

/**
 * Splits the stream into transcript (first "U: …" line) and answer. If the model does not follow the
 * format, everything is treated as the answer so nothing is lost.
 */
export function createTranscriptSplitter(handlers: {
  onTranscript: (text: string) => void;
  onAnswer: (chunk: string) => void;
}) {
  let state: 'head' | 'body' = 'head';
  let buffer = '';

  const toBody = (text: string) => {
    state = 'body';
    buffer = '';
    if (text) handlers.onAnswer(text);
  };

  function push(chunk: string) {
    if (state === 'body') {
      handlers.onAnswer(chunk);
      return;
    }
    buffer += chunk;
    const head = buffer.trimStart();
    if (head.length >= 2 && !head.startsWith('U:')) return toBody(buffer);
    if (head.length < 2) return;
    const newline = buffer.indexOf('\n');
    if (newline < 0) {
      if (buffer.length > HEAD_LIMIT) {
        // Never saw a line break: treat the head as the transcript only if it is short, else as answer.
        handlers.onTranscript(buffer.replace(/^\s*U:\s*/, '').trim());
        toBody('');
      }
      return;
    }
    const line = buffer.slice(0, newline);
    const rest = buffer.slice(newline + 1);
    handlers.onTranscript(line.replace(/^\s*U:\s*/, '').trim());
    toBody(rest);
  }

  function finish() {
    if (state !== 'head' || !buffer) return;
    const head = buffer.trimStart();
    if (head.startsWith('U:')) {
      handlers.onTranscript(head.replace(/^U:\s*/, '').trim());
      toBody('');
    } else {
      toBody(buffer);
    }
  }

  return { push, finish };
}

export type DirectAudioErrorKind = 'timeout' | 'failed';

export class DirectAudioError extends Error {
  constructor(
    readonly kind: DirectAudioErrorKind,
    message: string,
    /** True when some answer text had already been delivered (then falling back would repeat it). */
    readonly answerStarted: boolean,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'DirectAudioError';
  }
}

export interface DirectAudioRequest {
  pcm: Float32Array;
  rate: number;
  history: { role: 'user' | 'assistant'; text: string }[];
  systemPrompt: string;
  signal?: AbortSignal;
  onTranscript: (text: string) => void;
  onAnswer: (chunk: string) => void;
}

export interface DirectAudioSend {
  (
    userMessage: string,
    onChunk: (chunk: string) => void,
    history: { role: 'user' | 'assistant'; text: string }[],
    options: {
      systemPrompt: string;
      signal: AbortSignal;
      audio: { mimeType: string; data: string };
    },
  ): Promise<void>;
}

export function createDirectAudio(deps: { send: DirectAudioSend; firstTokenTimeoutMs?: number }) {
  let failures = 0;

  const available = (seconds: number) =>
    failures < MAX_CONSECUTIVE_FAILURES && seconds > 0.24 && seconds <= MAX_DIRECT_SECONDS;

  async function ask(request: DirectAudioRequest): Promise<void> {
    const seconds = request.pcm.length / request.rate;
    const ctrl = new AbortController();
    let timedOut = false;
    let answerStarted = false;
    let gotText = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, deps.firstTokenTimeoutMs ?? FIRST_TOKEN_TIMEOUT_MS);
    const onUserAbort = () => ctrl.abort();
    if (request.signal?.aborted) onUserAbort();
    else request.signal?.addEventListener('abort', onUserAbort, { once: true });

    const splitter = createTranscriptSplitter({
      onTranscript: request.onTranscript,
      onAnswer: (chunk) => {
        if (chunk.trim()) answerStarted = true;
        request.onAnswer(chunk);
      },
    });

    count('direct_audio_request');
    try {
      await deps.send(
        '',
        (chunk) => {
          if (!gotText && chunk) {
            gotText = true;
            clearTimeout(timer);
          }
          splitter.push(chunk);
        },
        request.history,
        {
          systemPrompt: request.systemPrompt + DIRECT_AUDIO_PROMPT_SUFFIX,
          signal: ctrl.signal,
          audio: { mimeType: 'audio/wav', data: pcmToWavBase64(request.pcm, request.rate) },
        },
      );
      splitter.finish();
      failures = 0;
    } catch (error) {
      if (request.signal?.aborted) throw error; // user abort (barge-in / new utterance): not a failure
      failures += 1;
      count('direct_audio_failed');
      if (timedOut && !gotText) {
        throw new DirectAudioError(
          'timeout',
          `Gemini က ${Math.round((deps.firstTokenTimeoutMs ?? FIRST_TOKEN_TIMEOUT_MS) / 1000)} စက္ကန့်အတွင်း မဖြေပါ (audio ${seconds.toFixed(1)}s)`,
          false,
          error,
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new DirectAudioError('failed', message, answerStarted, error);
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onUserAbort);
    }
  }

  return {
    available,
    ask,
    reset: () => {
      failures = 0;
    },
  };
}
