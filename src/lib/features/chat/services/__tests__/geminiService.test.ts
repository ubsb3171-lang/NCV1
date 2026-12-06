import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { generateContentStreamMock, generateContentMock, invokeMock, MockChannel } = vi.hoisted(
  () => {
    class HoistedChannel<T = unknown> {
      onmessage: (response: T) => void = () => {};
    }
    return {
      generateContentStreamMock: vi.fn(),
      generateContentMock: vi.fn(),
      invokeMock: vi.fn(),
      MockChannel: HoistedChannel,
    };
  },
);

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function GoogleGenAI() {
    return {
      models: {
        generateContentStream: generateContentStreamMock,
        generateContent: generateContentMock,
      },
    };
  }),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
  Channel: MockChannel,
}));

import { GoogleGenAI } from '@google/genai';
import { GEMINI_MODEL, generateContent, generateContentStream, testApiKey } from '../geminiService';

describe('geminiService', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.setItem('nova-gemini-api-key', '  test-key  ');
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.clearAllMocks();
    generateContentStreamMock.mockResolvedValue(
      (async function* () {
        yield { text: 'Hello' };
        yield { text: ' again' };
      })(),
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('sends prior turns in Gemini role format and streams the current reply', async () => {
    const chunks: string[] = [];
    const history = [
      { role: 'user' as const, text: 'First question' },
      { role: 'assistant' as const, text: 'First answer' },
    ];

    const answer = await generateContentStream(
      'Follow-up question',
      (chunk) => chunks.push(chunk),
      undefined,
      history,
    );

    expect(GoogleGenAI).toHaveBeenCalledWith({ apiKey: 'test-key' });
    expect(generateContentStreamMock).toHaveBeenCalledWith({
      model: GEMINI_MODEL,
      contents: [
        { role: 'user', parts: [{ text: 'First question' }] },
        { role: 'model', parts: [{ text: 'First answer' }] },
        { role: 'user', parts: [{ text: 'Follow-up question' }] },
      ],
      config: undefined,
    });
    expect(answer).toBe('Hello again');
    expect(chunks).toEqual(['Hello', ' again']);
  });

  it('falls back to minimal REST SSE fetch when SDK throws Failed to fetch in browser mode', async () => {
    generateContentStreamMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const sseBody = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"thought","thought":true},{"text":"Mingalaba"}]}}]}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"!"}]}}]}\n\n'),
        );
        controller.close();
      },
    });

    const fetchMock = vi.fn().mockResolvedValue(new Response(sseBody, { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const chunks: string[] = [];
    const answer = await generateContentStream('Hi', (chunk) => chunks.push(chunk));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse&key=test-key`,
    );
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(chunks).toEqual(['Mingalaba', '!']);
    expect(answer).toBe('Mingalaba!');
  });

  it('surfaces an informative error if both SDK and REST fallback fail to fetch', async () => {
    generateContentStreamMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    globalThis.fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch')) as unknown as typeof fetch;

    await expect(generateContentStream('Hi', () => {})).rejects.toThrow(
      /Unable to reach Gemini API \(Failed to fetch\)/,
    );
  });

  it('uses the Rust stream directly in Tauri without a WebView fetch attempt', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invokeMock.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command === 'gemini_generate_content_stream') {
        const channel = args.onChunk as { onmessage: (chunk: string) => void };
        channel.onmessage('Part 1 ');
        channel.onmessage('Part 2');
        return 'Part 1 Part 2';
      }
      throw new Error(`Unexpected Tauri command: ${command}`);
    });

    const chunks: string[] = [];
    const answer = await generateContentStream('Hello', (chunk) => chunks.push(chunk), 'Be brief');

    expect(invokeMock).toHaveBeenCalledWith(
      'gemini_generate_content_stream',
      expect.objectContaining({
        model: GEMINI_MODEL,
        contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
        systemPrompt: 'Be brief',
      }),
    );
    expect(generateContentStreamMock).not.toHaveBeenCalled();
    expect(chunks).toEqual(['Part 1 ', 'Part 2']);
    expect(answer).toBe('Part 1 Part 2');
  });

  it('uses the Rust command for Tauri content and validates the key through Tauri IPC', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'gemini_test_api_key') return { valid: true };
      if (command === 'gemini_generate_content') return 'Done';
      throw new Error(`Unexpected Tauri command: ${command}`);
    });

    const check = await testApiKey('  my-key  ');
    const reply = await generateContent('Ping');

    expect(check).toEqual({ valid: true });
    expect(reply).toBe('Done');
    expect(invokeMock).toHaveBeenCalledWith('gemini_test_api_key', { apiKey: 'my-key' });
    expect(invokeMock).toHaveBeenCalledWith(
      'gemini_generate_content',
      expect.objectContaining({
        model: GEMINI_MODEL,
        contents: [{ role: 'user', parts: [{ text: 'Ping' }] }],
      }),
    );
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it('rotates to another model after a native service-unavailable response', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    invokeMock
      .mockRejectedValueOnce(new Error('HTTP 503: service unavailable'))
      .mockResolvedValueOnce('Fallback answer');

    await expect(generateContent('Ping')).resolves.toBe('Fallback answer');
    const models = invokeMock.mock.calls
      .filter(([command]) => command === 'gemini_generate_content')
      .map(([, args]) => (args as { model: string }).model);
    expect(models).toHaveLength(2);
    expect(models[0]).not.toBe(models[1]);
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it('does not retry a stream after delivering partial text', async () => {
    generateContentStreamMock.mockResolvedValueOnce(
      (async function* () {
        yield { text: 'Partial' };
        throw Object.assign(new Error('RESOURCE_EXHAUSTED: quota exceeded'), { status: 429 });
      })(),
    );

    const chunks: string[] = [];
    await expect(generateContentStream('Hello', (chunk) => chunks.push(chunk))).rejects.toThrow(
      'quota exceeded',
    );
    expect(generateContentStreamMock).toHaveBeenCalledTimes(1);
    expect(chunks).toEqual(['Partial']);
  });

  it('rotates through all configured models when the API reports exhausted quotas', async () => {
    const quotaError = () =>
      Object.assign(new Error('RESOURCE_EXHAUSTED: quota exceeded'), { status: 429 });
    generateContentMock
      .mockRejectedValueOnce(quotaError())
      .mockRejectedValueOnce(quotaError())
      .mockRejectedValueOnce(quotaError());
    await expect(generateContent('Ping')).rejects.toThrow('quota exceeded');
    expect(generateContentMock).toHaveBeenCalledTimes(3);
    expect(
      generateContentMock.mock.calls.map(([request]) => request.model).sort(),
    ).toEqual([GEMINI_MODEL, 'gemini-3.1-flash-lite', 'gemini-3.8-flash'].sort());

    generateContentStreamMock
      .mockRejectedValueOnce(quotaError())
      .mockRejectedValueOnce(quotaError())
      .mockRejectedValueOnce(quotaError());
    await expect(generateContentStream('Hello', () => {})).rejects.toThrow('quota exceeded');
    expect(generateContentStreamMock).toHaveBeenCalledTimes(3);
    expect(
      generateContentStreamMock.mock.calls.map(([request]) => request.model).sort(),
    ).toEqual([GEMINI_MODEL, 'gemini-3.1-flash-lite', 'gemini-3.8-flash'].sort());
  });

  it('moves to the next model when the selected model is unavailable', async () => {
    generateContentMock
      .mockRejectedValueOnce(Object.assign(new Error('Model not found'), { status: 404 }))
      .mockResolvedValueOnce({ text: 'Fallback answer' });

    await expect(generateContent('Ping')).resolves.toBe('Fallback answer');
    const contentModels = generateContentMock.mock.calls.map(([request]) => request.model);
    expect(contentModels).toHaveLength(2);
    expect(contentModels[0]).not.toBe(contentModels[1]);

    generateContentStreamMock
      .mockRejectedValueOnce(Object.assign(new Error('Model not found'), { status: 404 }))
      .mockResolvedValueOnce(
        (async function* () {
          yield { text: 'Stream fallback' };
        })(),
      );

    const chunks: string[] = [];
    await expect(generateContentStream('Hello', (chunk) => chunks.push(chunk))).resolves.toBe(
      'Stream fallback',
    );
    const streamModels = generateContentStreamMock.mock.calls.map(([request]) => request.model);
    expect(streamModels).toHaveLength(2);
    expect(streamModels[0]).not.toBe(streamModels[1]);
    expect(chunks).toEqual(['Stream fallback']);
  });
});
