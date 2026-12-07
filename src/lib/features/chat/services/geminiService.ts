/**
 * geminiService.ts
 *
 * Handles all Gemini API interactions and secure API key management via Tauri.
 * - API key is stored in OS native keychain (Windows Credential Manager, etc.)
 * - Uses the modern @google/genai SDK for Gemini requests.
 * - In Tauri, falls back to native Rust HTTP when WebView2 cannot fetch Gemini.
 * - In browser mode, falls back to minimal REST fetch when SDK fetch fails.
 */

import { GoogleGenAI, type Content } from '@google/genai';
import { logger } from '$lib/utils/logger';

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
}

// ─── Gemini API ────────────────────────────────────────────────────────────

/**
 * The default stable Flash model for conversational responses.
 */
export const GEMINI_MODEL = 'gemini-3.8-flash';

export interface ConversationTurn {
  role: 'user' | 'assistant';
  text: string;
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

function buildRestRequestBody(contents: Content[], systemPrompt?: string): Record<string, unknown> {
  const body: Record<string, unknown> = { contents };
  const trimmedSystem = systemPrompt?.trim();
  if (trimmedSystem) {
    body.systemInstruction = { parts: [{ text: trimmedSystem }] };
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

function errorMessageOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : String(err);
}

function isModelNotFoundError(message: string): boolean {
  const lower = message.toLowerCase();
  return lower.includes('404') || lower.includes('not found') || lower.includes('not_found');
}

function isFetchNetworkError(err: unknown): boolean {
  const msg = errorMessageOf(err).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed')
  );
}

function toFriendlyError(err: unknown): Error {
  const message = errorMessageOf(err);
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
  try {
    const body = (await res.json()) as GeminiRestResponsePayload;
    if (body?.error?.message) {
      errMsg = `HTTP ${res.status}: ${body.error.message}`;
    }
  } catch {
    // ignore parse errors
  }
  return new Error(errMsg);
}

async function generateContentRestFallback(
  apiKey: string,
  contents: Content[],
  systemPrompt?: string,
): Promise<string> {
  const res = await fetch(
    `${GEMINI_API_BASE}/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`,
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
  contents: Content[],
  onChunk: (chunk: string) => void,
  systemPrompt?: string,
): Promise<string> {
  const res = await fetch(
    `${GEMINI_API_BASE}/models/${encodeURIComponent(GEMINI_MODEL)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRestRequestBody(contents, systemPrompt)),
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
    const chunkText = extractTextFromRestPayload(json);
    if (chunkText) {
      fullText += chunkText;
      onChunk(chunkText);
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

  const ai = getGenAI(apiKey);

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: userMessage,
      config: systemPrompt ? { systemInstruction: systemPrompt } : undefined,
    });
    return response.text ?? '';
  } catch (err) {
    if (isFetchNetworkError(err)) {
      logger.warn('Gemini SDK fetch failed; retrying with the available HTTP fallback');
      try {
        if (isTauriRuntime()) {
          return await tauriInvoke<string>('gemini_generate_content', {
            model: GEMINI_MODEL,
            contents: buildContents(userMessage),
            systemPrompt: systemPrompt ?? null,
          });
        }
        return await generateContentRestFallback(
          apiKey,
          buildContents(userMessage),
          systemPrompt,
        );
      } catch (fallbackErr) {
        logger.error('Gemini REST fallback error:', fallbackErr);
        if (isModelNotFoundError(errorMessageOf(fallbackErr))) {
          await listModels(apiKey);
        }
        throw toFriendlyError(fallbackErr);
      }
    }

    logger.error('Gemini API error:', err);
    if (isModelNotFoundError(errorMessageOf(err))) {
      await listModels(apiKey);
    }
    throw toFriendlyError(err);
  }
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
): Promise<string> {
  const contents = buildContents(userMessage, history);
  const apiKey = await getApiKey();
  if (!apiKey) {
    throw new Error('API Key is missing. Please set your Gemini API Key in Settings.');
  }

  const ai = getGenAI(apiKey);

  let fullText = '';
  try {
    const stream = await ai.models.generateContentStream({
      model: GEMINI_MODEL,
      contents,
      config: systemPrompt ? { systemInstruction: systemPrompt } : undefined,
    });

    for await (const chunk of stream) {
      const chunkText = chunk.text;
      if (chunkText) {
        fullText += chunkText;
        onChunk(chunkText);
      }
    }
  } catch (err) {
    if (isFetchNetworkError(err) && !fullText) {
      logger.warn('Gemini SDK streaming fetch failed; retrying with the available HTTP fallback');
      try {
        if (isTauriRuntime()) {
          const { invoke, Channel } = await import('@tauri-apps/api/core');
          const channel = new Channel<string>();
          channel.onmessage = (chunk) => {
            if (chunk) onChunk(chunk);
          };
          return await invoke<string>('gemini_generate_content_stream', {
            model: GEMINI_MODEL,
            contents,
            systemPrompt: systemPrompt ?? null,
            onChunk: channel,
          });
        }
        return await generateContentStreamRestFallback(apiKey, contents, onChunk, systemPrompt);
      } catch (fallbackErr) {
        logger.error('Gemini streaming fallback error:', fallbackErr);
        if (isModelNotFoundError(errorMessageOf(fallbackErr))) {
          await listModels(apiKey);
        }
        throw toFriendlyError(fallbackErr);
      }
    }

    logger.error('Gemini API streaming error:', err);
    if (isModelNotFoundError(errorMessageOf(err))) {
      logger.info('Model not found, attempting to list available models for debugging.');
      await listModels(apiKey);
    }
    throw toFriendlyError(err);
  }

  return fullText;
}
