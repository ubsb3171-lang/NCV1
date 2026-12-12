import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { chatService } from '$lib/features/chat/services/chatService';
import {
  getApiKey,
  type ConversationTurn,
} from '$lib/features/chat/services/geminiService';
import { GEMINI_MODEL } from '$lib/features/chat/services/geminiService';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';
import { pcmToWavBase64 } from './cloudStt';
import { transcribePcm } from './sttService';

const DIRECT_PROMPT =
  'Transcribe the speech in its original language. ' +
  'Then answer the user in the same language. ' +
  'Return exactly two lines in this format:\n' +
  'U: <transcript>\nA: <answer>';

export interface DirectAudioCallbacks {
  onTranscript?: (text: string) => string | void;
  onAnswer?: (text: string) => void;
}

export interface DirectAudioOptions {
  history?: ConversationTurn[];
  systemPrompt?: string;
  signal?: AbortSignal;
  callbacks?: DirectAudioCallbacks;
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

export function createDirectAudio(deps: {
  generate: DirectGenerate;
  local: LocalDirectFallback;
  timeoutMs?: number;
}) {
  let consecutiveFailures = 0;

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
    const u = text.indexOf('U:');
    const a = text.indexOf('A:', u + 2);
    if (u < 0 || a < 0) return { transcript: '', answer: '' };
    return {
      transcript: text.slice(u + 2, a).trim(),
      answer: text.slice(a + 2).trimStart(),
    };
  }

  function parseFinal(text: string): { transcript: string; answer: string } {
    const parsed = parsePartial(text);
    if (!parsed.transcript || !parsed.answer) {
      throw new Error('Gemini direct audio response did not contain U: and A:');
    }
    return parsed;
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

    const timeout = requestSignal(deps.timeoutMs ?? 8000, options.signal);
    let raw = '';
    let emittedAnswer = '';
    let emittedTranscript = false;
    let transcript = '';
    try {
      const stream = await deps.generate({
        model: GEMINI_MODEL,
        contents: [
          { text: DIRECT_PROMPT },
          { inlineData: { mimeType: 'audio/wav', data: pcmToWavBase64(pcm, rate) } },
        ],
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
          const transformed = options.callbacks?.onTranscript?.(partial.transcript);
          transcript = typeof transformed === 'string' ? transformed : partial.transcript;
        }
        if (partial.answer.length > emittedAnswer.length) {
          const delta = partial.answer.slice(emittedAnswer.length);
          emittedAnswer = partial.answer;
          options.callbacks?.onAnswer?.(delta);
        }
      }
      const parsed = parseFinal(raw);
      if (!emittedTranscript) {
        const transformed = options.callbacks?.onTranscript?.(parsed.transcript);
        transcript = typeof transformed === 'string' ? transformed : parsed.transcript;
      }
      consecutiveFailures = 0;
      return { ...parsed, transcript, source: 'cloud' };
    } catch (error) {
      timeout.clear();
      if (options.signal?.aborted) throw error;
      consecutiveFailures += 1;
      if (consecutiveFailures < 2) throw error;
      const result = await deps.local(pcm, rate, options);
      consecutiveFailures = 0;
      return result;
    }
  }

  return {
    answer,
    reset: () => {
      consecutiveFailures = 0;
    },
  };
}

export const directAudio = createDirectAudio({
  generate: async (request) => {
    const apiKey = await getApiKey();
    if (!apiKey) throw Object.assign(new Error('API Key is missing'), { status: 401 });
    const ai = new GoogleGenAI({ apiKey });
    return ai.models.generateContentStream(
      request as Parameters<typeof ai.models.generateContentStream>[0],
    );
  },
  local: async (pcm, rate, options) => {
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
