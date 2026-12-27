import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { chatService } from '$lib/features/chat/services/chatService';
import { getApiKey, type ConversationTurn } from '$lib/features/chat/services/geminiService';
import { GEMINI_MODELS } from '$lib/features/chat/services/geminiModels';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';
import { count } from './callMetrics';
import { pcmToWavBase64 } from './cloudStt';
import { classifyGeminiError } from './geminiError';
import { transcribePcm } from './sttService';
import {
  cooldownUntilForError,
  createModelCooldown,
  type ModelCooldownKind,
} from '$lib/features/chat/services/modelCooldown';

const DIRECT_PROMPT =
  'Transcribe the speech in its original language. ' +
  'Then answer the user in the same language. ' +
  'When code-switching, keep English words, names, and technical terms in standard English spelling; do not transliterate them into Burmese script. ' +
  'Return exactly two lines in this format:\n' +
  'U: <transcript>\nA: <answer>';

/**
 * Only the flash-lite models accept thinkingLevel MINIMAL (3.8-flash bottoms out at LOW), so
 * direct audio rotates between those. A model that hits quota/5xx is parked for a while.
 */
const DIRECT_MODELS = GEMINI_MODELS.filter((model) => model.includes('flash-lite'));
const COOLDOWN_MS = { quota: 60_000, server: 30_000, model_missing: 600_000 } as const;
/** After this many consecutive failed turns the cloud is skipped for BREAKER_MS. */
const BREAKER_FAILURES = 2;
const BREAKER_MS = 60_000;
const FALLBACK_NOTE = 'Gemini မရသဖြင့် local STT နဲ့ ဖြေထားပါတယ်။';

export interface DirectAudioCallbacks {
  onTranscript?: (text: string) => string | void;
  onAnswer?: (text: string) => void;
}

export interface DirectAudioOptions {
  history?: ConversationTurn[];
  systemPrompt?: string;
  signal?: AbortSignal;
  callbacks?: DirectAudioCallbacks;
  /** Earlier part of the same message (cancelled turn). The model answers the whole message. */
  priorText?: string;
}

export interface DirectAudioResult {
  transcript: string;
  answer: string;
  source: 'cloud' | 'local';
  note?: string;
}

export interface DirectGenerateRequest {
  model: string;
  contents: unknown[];
  config: {
    abortSignal: AbortSignal;
    systemInstruction?: string;
    thinkingConfig: { thinkingLevel: ThinkingLevel };
  };
}

type DirectStream = AsyncIterable<{ text?: string }>;

export type DirectGenerate = (request: DirectGenerateRequest) => Promise<DirectStream>;

export type LocalDirectFallback = (
  pcm: Float32Array,
  rate: number,
  options: DirectAudioOptions,
) => Promise<DirectAudioResult>;

/** The model sometimes "transcribes" the instructions themselves or leaves format placeholders. */
export function isPromptEcho(text: string): boolean {
  return /<\s*(?:transcript|answer)\s*>|Return exactly two lines|Transcribe the speech in its original language/iu.test(
    text,
  );
}

export function createDirectAudio(deps: {
  generate: DirectGenerate;
  local: LocalDirectFallback;
  timeoutMs?: number;
}) {
  let consecutiveFailures = 0;
  let cloudBlockedUntil = 0;
  const modelCooldown = createModelCooldown();

  function requestSignal(ms: number, userSignal?: AbortSignal) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => controller.abort();
    const clear = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    if (userSignal?.aborted) {
      abort();
    } else {
      timer = setTimeout(abort, ms);
      userSignal?.addEventListener('abort', abort, { once: true });
    }
    controller.signal.addEventListener('abort', clear, { once: true });
    return { signal: controller.signal, clear };
  }

  function parsePartial(text: string): { transcript: string; answer: string } {
    // Use the LAST "U:" line that has an "A:" after it, so an echoed copy of the format
    // instructions ("U: <transcript> / A: <answer>") can never be taken for the real reply.
    const uLines = [...text.matchAll(/(?:^|\n)[ \t]*U:[ \t]*/g)];
    for (let i = uLines.length - 1; i >= 0; i--) {
      const start = (uLines[i].index ?? 0) + uLines[i][0].length;
      const rest = text.slice(start);
      const a = /\n[ \t]*A:[ \t]*/.exec(rest) ?? /[ \t]A:[ \t]*/.exec(rest);
      if (!a) continue;
      const transcript = rest.slice(0, a.index).trim();
      const answer = rest.slice(a.index + a[0].length).trimStart();
      if (isPromptEcho(transcript) || !transcript) continue;
      return { transcript, answer };
    }
    return { transcript: '', answer: '' };
  }

  function parseFinal(text: string): { transcript: string; answer: string } {
    const parsed = parsePartial(text);
    if (!parsed.transcript || !parsed.answer) {
      throw new Error('Gemini direct audio response did not contain U: and A:');
    }
    return parsed;
  }

  function buildContents(
    pcm: Float32Array,
    rate: number,
    priorText?: string,
    history?: ConversationTurn[],
  ): unknown[] {
    const parts: unknown[] = [{ text: DIRECT_PROMPT }];
    const prior = priorText?.trim();
    if (prior) {
      parts.push({
        text:
          `Earlier part of the same message, already transcribed: "${prior}"\n` +
          'The audio below continues it. After "U:" write only the words spoken in the audio, ' +
          'but answer the whole message.',
      });
    }
    parts.push({ inlineData: { mimeType: 'audio/wav', data: pcmToWavBase64(pcm, rate) } });
    if (!history?.length) return parts;
    return [
      ...history.map((turn) => ({
        role: turn.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: turn.text }],
      })),
      { role: 'user', parts },
    ];
  }

  /** One request to one model. `progress.started` flips once transcript/answer reached the caller. */
  async function attempt(
    model: string,
    pcm: Float32Array,
    rate: number,
    options: DirectAudioOptions,
    progress: { started: boolean },
  ): Promise<DirectAudioResult> {
    const timeout = requestSignal(deps.timeoutMs ?? 8000, options.signal);
    let raw = '';
    let emittedAnswer = '';
    let emittedTranscript = false;
    let droppedTranscript = false;
    let transcript = '';
    try {
      const stream = await deps.generate({
        model,
        contents: buildContents(pcm, rate, options.priorText, options.history),
        config: {
          abortSignal: timeout.signal,
          ...(options.systemPrompt ? { systemInstruction: options.systemPrompt } : {}),
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      });
      for await (const chunk of stream) {
        if (!chunk.text) continue;
        timeout.clear();
        raw += chunk.text;
        const partial = parsePartial(raw);
        if (!emittedTranscript && partial.transcript && partial.answer) {
          emittedTranscript = true;
          progress.started = true;
          const transformed = options.callbacks?.onTranscript?.(partial.transcript);
          if (typeof transformed === 'string') {
            transcript = transformed;
            droppedTranscript = transformed.length === 0;
          } else {
            transcript = partial.transcript;
          }
        }
        if (!droppedTranscript && partial.answer.length > emittedAnswer.length) {
          const delta = partial.answer.slice(emittedAnswer.length);
          emittedAnswer = partial.answer;
          progress.started = true;
          options.callbacks?.onAnswer?.(delta);
        }
      }
      const parsed = parseFinal(raw);
      if (!emittedTranscript) {
        progress.started = true;
        const transformed = options.callbacks?.onTranscript?.(parsed.transcript);
        if (typeof transformed === 'string') {
          transcript = transformed;
          droppedTranscript = transformed.length === 0;
        } else {
          transcript = parsed.transcript;
        }
      }
      return {
        transcript,
        answer: droppedTranscript ? '' : parsed.answer,
        source: 'cloud',
      };
    } finally {
      timeout.clear();
    }
  }

  function cloudModels(now: number): string[] {
    return modelCooldown.available(DIRECT_MODELS);
  }

  async function answer(
    pcm: Float32Array,
    rate: number,
    options: DirectAudioOptions = {},
  ): Promise<DirectAudioResult> {
    if (options.signal?.aborted) {
      throw Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
    }
    if (voiceSettings.sttMode === 'local') {
      consecutiveFailures = 0;
      return deps.local(pcm, rate, options);
    }
    if (!pcm.some((value) => Math.abs(value) > 0.01)) {
      return deps.local(pcm, rate, options);
    }

    const now = Date.now();
    const models = now < cloudBlockedUntil ? [] : cloudModels(now);
    if (models.length === 0) {
      // Breaker open (or every model parked): stay on local without waiting for a timeout.
      const result = await deps.local(pcm, rate, options);
      return { ...result, note: result.note ?? FALLBACK_NOTE };
    }

    let lastError: unknown;
    for (const model of models) {
      const progress = { started: false };
      try {
        const result = await attempt(model, pcm, rate, options, progress);
        consecutiveFailures = 0;
        return result;
      } catch (error) {
        if (options.signal?.aborted) throw error;
        lastError = error;
        if (progress.started) {
          // Part of the answer was already spoken: a retry or local answer would repeat it.
          registerFailure();
          throw error;
        }
        const classified = classifyGeminiError(error);
        const cooldown = classified.tryNextModel
          ? COOLDOWN_MS[classified.kind as keyof typeof COOLDOWN_MS]
          : undefined;
        if (cooldown === undefined) break; // timeout, network, bad audio: do not burn more time
        modelCooldown.block(
          model,
          cooldownUntilForError(error, classified.kind as ModelCooldownKind, Date.now()),
        );
      }
    }

    // Nothing reached the user yet: answer this turn locally instead of losing it.
    if (options.signal?.aborted) throw lastError;
    registerFailure();
    const result = await deps.local(pcm, rate, options);
    return { ...result, note: result.note ?? FALLBACK_NOTE };
  }

  function registerFailure() {
    consecutiveFailures += 1;
    if (consecutiveFailures >= BREAKER_FAILURES) {
      cloudBlockedUntil = Date.now() + BREAKER_MS;
      consecutiveFailures = 0;
    }
  }

  return {
    answer,
    reset: () => {
      consecutiveFailures = 0;
      cloudBlockedUntil = 0;
      modelCooldown.reset();
    },
  };
}

export const directAudio = createDirectAudio({
  generate: async (request) => {
    count('direct_gemini_request'); // every Gemini call: model rotation included
    const apiKey = await getApiKey();
    if (!apiKey) throw Object.assign(new Error('API Key is missing'), { status: 401 });
    const ai = new GoogleGenAI({ apiKey });
    return ai.models.generateContentStream(
      request as Parameters<typeof ai.models.generateContentStream>[0],
    );
  },
  local: async (pcm, rate, options) => {
    count('direct_local_run');
    let transcript = (await transcribePcm(pcm, rate)).trim();
    const transformed = options.callbacks?.onTranscript?.(transcript);
    if (typeof transformed === 'string') transcript = transformed;
    if (!transcript) return { transcript: '', answer: '', source: 'local' };
    let answer = '';
    await chatService.sendMessageStream(
      transcript,
      (chunk) => {
        answer += chunk;
        options.callbacks?.onAnswer?.(chunk);
      },
      options.history,
      { systemPrompt: options.systemPrompt, signal: options.signal },
    );
    return { transcript, answer, source: 'local' };
  },
});

export const resetDirectAudio = () => directAudio.reset();
