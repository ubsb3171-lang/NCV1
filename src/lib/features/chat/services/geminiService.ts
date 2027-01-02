/**
 * geminiService.ts
 *
 * Handles all Gemini API interactions and secure API key management via Tauri.
 * - API key is stored in OS native keychain (Windows Credential Manager, etc.)
 * - Uses the modern @google/genai SDK for Gemini requests.
 * - In Tauri, falls back to native Rust HTTP when WebView2 cannot fetch Gemini.
 * - In browser mode, falls back to minimal REST fetch when SDK fetch fails.
 */

import { GoogleGenAI, ThinkingLevel, type Content } from '@google/genai';
import { logger } from '$lib/utils/logger';
import { classifyGeminiError } from '$lib/features/voice/services/geminiError';
import { GEMINI_MODELS } from './geminiModels';
import {
  cooldownUntilForError,
  sharedModelCooldown,
  type ModelCooldownKind,
} from './modelCooldown';
import { count as countMetric } from '$lib/features/voice/services/callMetrics';

// Gemini REST API version used for direct REST calls (key validation, model listing, fallback).
const GEMINI_API_VERSION = 'v1beta';
const GEMINI_API_BASE = `https://generativelanguage.googleapis.com/${GEMINI_API_VERSION}`;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function tauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

// ─── API Key Management ────────────────────────────────────────────────────

/**
 * Retrieve API key from OS keychain (Tauri) or localStorage (browser fallback).
 */
export async function getApiKey(): Promise<string> {
  if (isTauriRuntime()) {
    try {
      const key = await tauriInvoke<string | null>('get_api_key');
      return (key ?? '').trim();
    } catch (err) {
      logger.error('Failed to get API key from keychain', err);
      return '';
    }
  }
  return (localStorage.getItem('nova-gemini-api-key') ?? '').trim();
}

/**
 * Save API key to OS keychain (Tauri) or localStorage (browser fallback).
 */
export async function saveApiKey(key: string): Promise<void> {
  const trimmed = key.trim();
  if (isTauriRuntime()) {
    try {
      await tauriInvoke<void>('save_api_key', { key: trimmed });
    } catch (err) {
      logger.error('Failed to save API key to keychain', err);
      throw err;
    }
  } else {
    localStorage.setItem('nova-gemini-api-key', trimmed);
  }
  sharedModelCooldown.activateApiKey(trimmed);
}

/**
 * Delete API key from OS keychain (Tauri) or localStorage (browser fallback).
 */
export async function deleteApiKey(): Promise<void> {
  if (isTauriRuntime()) {
    try {
      await tauriInvoke<void>('delete_api_key');
    } catch (err) {
      logger.error('Failed to delete API key from keychain', err);
    }
  } else {
    localStorage.removeItem('nova-gemini-api-key');
  }
  sharedModelCooldown.activateApiKey('');
}

// ─── Gemini API ────────────────────────────────────────────────────────────

export const GEMINI_MODEL = GEMINI_MODELS[0];
const modelCooldown = sharedModelCooldown;
const ALL_MODELS_BLOCKED_ERROR =
  'All configured Gemini models are temporarily unavailable. Please try again later.';

export function resetGeminiModelCooldown(): void {
  modelCooldown.reset();
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface StreamThinkingOptions {
  level: 'LOW';
  includeThoughts: boolean;
}

interface GeminiPartPayload {
  text?: string;
  thought?: boolean;
}

interface GeminiCandidatePayload {
  content?: {
    parts?: GeminiPartPayload[];
  };
}

interface GeminiRestResponsePayload {
  candidates?: GeminiCandidatePayload[];
  error?: {
    code?: number;
    message?: string;
    details?: unknown[];
  };
}

function getGenAI(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({ apiKey });
}

function buildContents(userMessage: string, history: ConversationTurn[] = []): Content[] {
  const contents: Content[] = history.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.text }],
  }));
  contents.push({ role: 'user', parts: [{ text: userMessage }] });
  return contents;
}

function thinkingLevelForModel(model: string): ThinkingLevel {
  return (model.includes('flash-lite') ? 'MINIMAL' : 'LOW') as ThinkingLevel;
}

function buildRestRequestBody(
  contents: Content[],
  systemPrompt?: string,
  thinkingLevel?: ThinkingLevel,
  includeThoughts = false,
): Record<string, unknown> {
  const body: Record<string, unknown> = { contents };
  const trimmedSystem = systemPrompt?.trim();
  if (trimmedSystem) {
    body.systemInstruction = { parts: [{ text: trimmedSystem }] };
  }
  if (thinkingLevel || includeThoughts) {
    body.generationConfig = {
      thinkingConfig: {
        ...(thinkingLevel ? { thinkingLevel } : {}),
        ...(includeThoughts ? { includeThoughts: true } : {}),
      },
    };
  }
  return body;
}

function extractTextFromRestPayload(payload: GeminiRestResponsePayload): string {
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  let out = '';
  for (const part of parts) {
    if (part.thought) continue;
    if (typeof part.text === 'string') {
      out += part.text;
    }
  }
  return out;
}

/** Error thrown when a caller-supplied AbortSignal cancels a request. */
function createAbortError(): Error {
  const err = new Error('The request was aborted.');
  err.name = 'AbortError';
  return err;
}

/** True for errors produced by a caller-initiated abort (never rotate models or fall back). */
export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : String(err);
}

function isModelNotFoundError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('404') || lower.includes('not found') || lower.includes('not_found');
}

function shouldTryNextModel(err: unknown): boolean {
  const message = errorMessageOf(err).toLowerCase();
  const status =
    err && typeof err === 'object'
      ? 'status' in err
        ? err.status
        : 'code' in err
          ? err.code
          : undefined
      : undefined;
  const statusText = typeof status === 'string' ? status.toLowerCase() : '';
  return (
    status === 404 ||
    status === 429 ||
    status === 503 ||
    statusText === '404' ||
    statusText === '429' ||
    statusText === '503' ||
    statusText === 'unavailable' ||
    statusText === 'not_found' ||
    statusText === 'resource_exhausted' ||
    isModelNotFoundError(message) ||
    /(?:http\s*)?429\b/.test(message) ||
    /\b503\b|"unavailable"|overloaded|high demand/.test(message) ||
    message.includes('resource_exhausted') ||
    message.includes('quota') ||
    message.includes('rate limit') ||
    message.includes('too many requests')
  );
}

function cooldownKind(err: unknown): ModelCooldownKind | undefined {
  const kind = classifyGeminiError(err).kind;
  if (kind === 'quota' || kind === 'server' || kind === 'model_missing') return kind;
  return undefined;
}

function isFetchNetworkError(err: unknown): boolean {
  const msg = errorMessageOf(err).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed') ||
    msg.includes('incomplete json segment at the end') ||
    msg.includes('exception parsing stream chunk')
  );
}

function toFriendlyError(err: unknown): Error {
  const message = errorMessageOf(err);
  if (classifyGeminiError(err).kind === 'quota') {
    return new Error('Gemini is temporarily over quota. Please try again later.');
  }
  if (isModelNotFoundError(message)) {
    return new Error(
      'This AI model is no longer available. Please update the application or change the model in the settings.',
    );
  }
  if (isFetchNetworkError(err)) {
    return new Error(
      'Unable to reach Gemini API (Failed to fetch). Check your internet connection, VPN/proxy, or firewall.',
    );
  }
  return err instanceof Error ? err : new Error(message);
}

// Minimal shape of the REST /models list response — only what we actually read.
interface GeminiModelListItem {
  name: string;
  supportedGenerationMethods?: string[];
}
interface GeminiModelListResponse {
  models?: GeminiModelListItem[];
}

/**
 * Validate an API key by calling the Gemini REST models endpoint.
 * In Tauri, executes through the Rust backend; in browser mode, uses direct fetch.
 * Returns { valid: boolean, error?: string } so callers can show the real error.
 */
export async function testApiKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) return { valid: false, error: 'API key is empty.' };

  if (isTauriRuntime()) {
    try {
      return await tauriInvoke<{ valid: boolean; error?: string }>('gemini_test_api_key', {
        apiKey: trimmed,
      });
    } catch (err) {
      const msg = errorMessageOf(err);
      logger.error('Gemini key validation IPC error:', msg);
      return { valid: false, error: msg };
    }
  }

  try {
    // Hit the models list endpoint — cheap, requires a valid key, no quota consumed
    const res = await fetch(`${GEMINI_API_BASE}/models?key=${encodeURIComponent(trimmed)}`, {
      method: 'GET',
    });

    if (res.ok) {
      return { valid: true };
    }

    // Parse error body for a helpful message
    let errMsg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      errMsg = body?.error?.message ?? errMsg;
    } catch {
      // ignore parse errors
    }
    logger.error('Gemini key validation failed:', errMsg);
    return { valid: false, error: errMsg };
  } catch (err) {
    const msg = errorMessageOf(err) || 'Network error';
    logger.error('Gemini key validation network error:', msg);
    return { valid: false, error: msg };
  }
}

/**
 * Lists available models for the given API key. For debugging purposes only
 * (used when a `model not found` error is caught, to log what IS available).
 */
async function listModels(apiKey: string): Promise<void> {
  try {
    const res = await fetch(`${GEMINI_API_BASE}/models?key=${encodeURIComponent(apiKey)}`, {
      method: 'GET',
    });
    const body: GeminiModelListResponse = await res.json();
    const modelIds = (body.models ?? []).map((m: GeminiModelListItem) => m.name).join(', ');
    logger.info('Available models:', modelIds);
  } catch (err) {
    logger.error('Failed to list models:', err);
  }
}

async function parseRestError(res: Response): Promise<Error> {
  let errMsg = `HTTP ${res.status}`;
  let details: unknown[] | undefined;
  try {
    const body = (await res.json()) as GeminiRestResponsePayload;
    if (body?.error?.message) {
      errMsg = `HTTP ${res.status}: ${body.error.message}`;
    }
    details = body?.error?.details;
  } catch {
    // ignore parse errors
  }
  const error = new Error(errMsg);
  if (details) (error as Error & { details?: unknown[] }).details = details;
  return error;
}

async function generateContentRestFallback(
  apiKey: string,
  model: string,
  contents: Content[],
  systemPrompt?: string,
): Promise<string> {
  const res = await fetch(
    `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRestRequestBody(contents, systemPrompt)),
    },
  );

  if (!res.ok) {
    throw await parseRestError(res);
  }

  const json = (await res.json()) as GeminiRestResponsePayload;
  return extractTextFromRestPayload(json);
}

async function generateContentStreamRestFallback(
  apiKey: string,
  model: string,
  contents: Content[],
  onChunk: (chunk: string) => void,
  systemPrompt?: string,
  signal?: AbortSignal,
  thinkingLevel?: ThinkingLevel,
  includeThoughts = false,
  onThought?: (chunk: string) => void,
): Promise<string> {
  const res = await fetch(
    `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        buildRestRequestBody(contents, systemPrompt, thinkingLevel, includeThoughts),
      ),
      // Only attach `signal` when one was supplied, so existing callers send the same request as before.
      ...(signal ? { signal } : {}),
    },
  );

  if (!res.ok) {
    throw await parseRestError(res);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Gemini stream response body is empty.');
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  const processEvent = (rawEvent: string) => {
    const dataLines = rawEvent
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) return;

    const payloadText = dataLines.join('\n').trim();
    if (!payloadText || payloadText === '[DONE]') return;

    const json = JSON.parse(payloadText) as GeminiRestResponsePayload;
    if (json.error?.message) {
      throw new Error(`HTTP ${json.error.code ?? 500}: ${json.error.message}`);
    }
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (typeof part.text !== 'string') continue;
      if (part.thought) {
        onThought?.(part.text);
      } else {
        fullText += part.text;
        onChunk(part.text);
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? '';
      for (const evt of events) {
        if (evt.trim()) processEvent(evt);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processEvent(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  return fullText;
}

/**
 * Send a message and receive a full (non-streaming) response.
 */
export async function generateContent(userMessage: string, systemPrompt?: string): Promise<string> {
  const apiKey = await getApiKey();
  if (!apiKey) {
    throw new Error('API Key is missing. Please set your Gemini API Key in Settings.');
  }
  sharedModelCooldown.activateApiKey(apiKey);

  const ai = getGenAI(apiKey);
  let lastError: unknown;

  const availableModels = modelCooldown.available(GEMINI_MODELS);
  if (availableModels.length === 0) throw new Error(ALL_MODELS_BLOCKED_ERROR);
  for (const model of availableModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: userMessage,
        config: systemPrompt ? { systemInstruction: systemPrompt } : undefined,
      });
      return response.text ?? '';
    } catch (err) {
      let modelError = err;
      if (isFetchNetworkError(err)) {
        logger.warn(`Gemini SDK fetch failed for ${model}; retrying through HTTP fallback`);
        try {
          const response = isTauriRuntime()
            ? await tauriInvoke<string>('gemini_generate_content', {
                model,
                contents: buildContents(userMessage),
                systemPrompt: systemPrompt ?? null,
              })
            : await generateContentRestFallback(
                apiKey,
                model,
                buildContents(userMessage),
                systemPrompt,
              );
          return response;
        } catch (fallbackError) {
          modelError = fallbackError;
        }
      }

      if (!shouldTryNextModel(modelError)) {
        logger.error('Gemini API error:', modelError);
        throw toFriendlyError(modelError);
      }

      lastError = modelError;
      const kind = cooldownKind(modelError);
      if (kind) {
        modelCooldown.block(model, cooldownUntilForError(modelError, kind));
      }
      logger.warn(`Gemini model ${model} is unavailable or over quota; trying the next model`);
    }
  }

  if (lastError && isModelNotFoundError(errorMessageOf(lastError))) {
    await listModels(apiKey);
  }
  throw toFriendlyError(lastError ?? new Error('All configured Gemini models failed.'));
}

/**
 * Send a message and receive a streaming response.
 * Calls `onChunk` for each text chunk as it arrives.
 * Returns the complete final text.
 */
export async function generateContentStream(
  userMessage: string,
  onChunk: (chunk: string) => void,
  systemPrompt?: string,
  history: ConversationTurn[] = [],
  signal?: AbortSignal,
  options?: {
    minimalThinking?: boolean;
    thinking?: StreamThinkingOptions;
    onThought?: (chunk: string) => void;
  },
): Promise<string> {
  if (signal?.aborted) throw createAbortError();
  const contents = buildContents(userMessage, history);
  const apiKey = await getApiKey();
  if (!apiKey) {
    throw new Error('API Key is missing. Please set your Gemini API Key in Settings.');
  }
  sharedModelCooldown.activateApiKey(apiKey);

  const ai = getGenAI(apiKey);
  let lastError: unknown;
  const minimalThinking = Boolean(options?.minimalThinking);
  const includeThoughts = options?.thinking?.includeThoughts ?? false;
  const onThought = includeThoughts ? options?.onThought : undefined;

  const availableModels = modelCooldown.available(GEMINI_MODELS);
  if (availableModels.length === 0) throw new Error(ALL_MODELS_BLOCKED_ERROR);
  for (let modelIndex = 0; modelIndex < availableModels.length; modelIndex++) {
    const model = availableModels[modelIndex];
    const thinkingLevel = options?.thinking
      ? ThinkingLevel.LOW
      : minimalThinking
        ? thinkingLevelForModel(model)
        : undefined;
    // `config` stays `undefined` unless a system prompt, abort signal, or thinkingLevel is supplied.
    const streamConfig =
      systemPrompt || signal || thinkingLevel
        ? {
            ...(systemPrompt ? { systemInstruction: systemPrompt } : {}),
            ...(signal ? { abortSignal: signal } : {}),
            ...(thinkingLevel
              ? {
                  thinkingConfig: {
                    thinkingLevel,
                    ...(includeThoughts ? { includeThoughts: true } : {}),
                  },
                }
              : {}),
          }
        : undefined;
    let responseText = '';
    let thoughtEmitted = false;
    const emitChunk = (chunk: string) => {
      // After an abort, late chunks must never reach the caller.
      if (signal?.aborted) return;
      responseText += chunk;
      onChunk(chunk);
    };
    const emitThought = (chunk: string) => {
      if (signal?.aborted) return;
      if (!chunk) {
        if (!thoughtEmitted) return;
        thoughtEmitted = false;
      } else {
        thoughtEmitted = true;
      }
      onThought?.(chunk);
    };

    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config: streamConfig,
      });

      for await (const chunk of stream) {
        if (signal?.aborted) throw createAbortError();
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (parts?.length) {
          for (const part of parts) {
            if (typeof part.text !== 'string') continue;
            if (part.thought) emitThought(part.text);
            else emitChunk(part.text);
          }
        } else if (!includeThoughts && chunk.text) {
          emitChunk(chunk.text);
        }
      }

      if (signal?.aborted) throw createAbortError();
      return responseText;
    } catch (err) {
      // User-initiated abort: stop immediately. No model rotation, no HTTP fallback, no retry.
      if (signal?.aborted || isAbortError(err)) {
        throw isAbortError(err) ? err : createAbortError();
      }

      if (responseText) {
        logger.error(
          'Gemini streaming failed after partial output; not retrying to avoid duplicate text:',
          err,
        );
        throw toFriendlyError(err);
      }

      let modelError = err;
      if (isFetchNetworkError(err)) {
        logger.warn(`Gemini SDK stream fetch failed for ${model}; retrying through HTTP fallback`);
        countMetric('gemini_stream_http_fallback');
        emitThought('');
        try {
          let response: string;
          if (isTauriRuntime()) {
            const { invoke, Channel } = await import('@tauri-apps/api/core');
            const channel = new Channel<string>();
            channel.onmessage = (chunk) => {
              if (chunk) emitChunk(chunk);
            };
            const thoughtChannel = onThought ? new Channel<string>() : undefined;
            if (thoughtChannel) {
              thoughtChannel.onmessage = (chunk) => emitThought(chunk);
            }
            const command = thoughtChannel
              ? 'gemini_generate_content_stream_with_thoughts'
              : 'gemini_generate_content_stream';
            response = await invoke<string>(command, {
              model,
              contents,
              systemPrompt: systemPrompt ?? null,
              onChunk: channel,
              ...(thoughtChannel ? { includeThoughts: true, onThought: thoughtChannel } : {}),
              ...(thinkingLevel ? { thinkingLevel } : {}),
            });
            if (signal?.aborted) throw createAbortError();
          } else {
            response = await generateContentStreamRestFallback(
              apiKey,
              model,
              contents,
              emitChunk,
              systemPrompt,
              signal,
              thinkingLevel,
              includeThoughts,
              emitThought,
            );
          }
          return response;
        } catch (fallbackError) {
          if (signal?.aborted || isAbortError(fallbackError)) {
            throw isAbortError(fallbackError) ? fallbackError : createAbortError();
          }
          if (responseText) {
            logger.error(
              'Gemini streaming fallback failed after partial output; not retrying to avoid duplicate text:',
              fallbackError,
            );
            throw toFriendlyError(fallbackError);
          }
          modelError = fallbackError;
        }
      }

      if (!shouldTryNextModel(modelError)) {
        logger.error('Gemini API streaming error:', modelError);
        throw toFriendlyError(modelError);
      }

      lastError = modelError;
      const kind = cooldownKind(modelError);
      if (kind) {
        modelCooldown.block(model, cooldownUntilForError(modelError, kind));
      }
      if (modelIndex < availableModels.length - 1) emitThought('');
      logger.warn(`Gemini model ${model} is unavailable or over quota; trying the next model`);
    }
  }

  if (lastError && isModelNotFoundError(errorMessageOf(lastError))) {
    await listModels(apiKey);
  }
  throw toFriendlyError(lastError ?? new Error('All configured Gemini models failed.'));
}
