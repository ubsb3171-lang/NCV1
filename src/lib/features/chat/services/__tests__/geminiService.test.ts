import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  generateContentStreamMock,
  generateContentMock,
  invokeMock,
  MockChannel,
  MockThinkingLevel,
} = vi.hoisted(() => {
  class HoistedChannel<T = unknown> {
    onmessage: (response: T) => void = () => {};
  }
  return {
    generateContentStreamMock: vi.fn(),
    generateContentMock: vi.fn(),
    invokeMock: vi.fn(),
    MockChannel: HoistedChannel,
    MockThinkingLevel: { LOW: 'LOW', MINIMAL: 'MINIMAL' },
  };
});

vi.mock('@google/genai', () => ({
  ThinkingLevel: MockThinkingLevel,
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
import {
  GEMINI_MODEL,
  generateContent,
  generateContentStream,
  resetGeminiModelCooldown,
  testApiKey,
} from '../geminiService';
import { GEMINI_MODELS, STT_MODELS } from '../geminiModels';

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
    vi.useRealTimers();
    resetGeminiModelCooldown();
  });

  it('puts gemini-3.5-flash-lite first for STT without changing the chat model order', () => {
    expect(STT_MODELS[0]).toBe('gemini-3.5-flash-lite');
    expect(GEMINI_MODELS[0]).toBe('gemini-3.5-flash-lite');
  });

  it('sends prior turns in Gemini role format and streams the current reply', async () => {
    expect(GEMINI_MODEL).toBe(GEMINI_MODELS[0]);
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
    const thoughts: string[] = [];
    const answer = await generateContentStream(
      'Hi',
      (chunk) => chunks.push(chunk),
      undefined,
      [],
      undefined,
      {
        thinking: { level: 'LOW', includeThoughts: true },
        onThought: (chunk) => thoughts.push(chunk),
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse&key=test-key`,
    );
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init?.body)).generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'LOW',
      includeThoughts: true,
    });
    expect(chunks).toEqual(['Mingalaba', '!']);
    expect(thoughts).toEqual(['thought']);
    expect(answer).toBe('Mingalaba!');
  });

  it('falls back to REST SSE when the SDK reports an incomplete JSON segment', async () => {
    generateContentStreamMock.mockRejectedValueOnce(
      new Error('Incomplete JSON segment at the end'),
    );

    const sseBody = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(
          encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"Recovered"}]}}]}\n\n'),
        );
        controller.close();
      },
    });
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(new Response(sseBody, { status: 200 })) as unknown as typeof fetch;

    await expect(generateContentStream('Hi', () => {})).resolves.toBe('Recovered');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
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

  it('falls back to the Rust stream when the Gemini SDK cannot fetch in Tauri', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    generateContentStreamMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    invokeMock.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command === 'get_api_key') return 'test-key';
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
    expect(generateContentStreamMock).toHaveBeenCalledWith({
      model: GEMINI_MODEL,
      contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
      config: { systemInstruction: 'Be brief' },
    });
    expect(chunks).toEqual(['Part 1 ', 'Part 2']);
    expect(answer).toBe('Part 1 Part 2');
  });

  it('forwards Tauri thought-channel messages separately from answer chunks', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    generateContentStreamMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    invokeMock.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command === 'get_api_key') return 'test-key';
      if (command === 'gemini_generate_content_stream_with_thoughts') {
        const answerChannel = args.onChunk as { onmessage: (chunk: string) => void };
        const thoughtChannel = args.onThought as { onmessage: (chunk: string) => void };
        thoughtChannel.onmessage('separate thought');
        answerChannel.onmessage('answer only');
        return 'answer only';
      }
      throw new Error(`Unexpected Tauri command: ${command}`);
    });

    const chunks: string[] = [];
    const thoughts: string[] = [];
    const answer = await generateContentStream(
      'Hello',
      (chunk) => chunks.push(chunk),
      undefined,
      [],
      undefined,
      {
        thinking: { level: 'LOW', includeThoughts: true },
        onThought: (chunk) => thoughts.push(chunk),
      },
    );

    expect(invokeMock).toHaveBeenCalledWith(
      'gemini_generate_content_stream_with_thoughts',
      expect.objectContaining({
        includeThoughts: true,
        thinkingLevel: 'LOW',
      }),
    );
    expect(thoughts).toEqual(['separate thought']);
    expect(chunks).toEqual(['answer only']);
    expect(answer).toBe('answer only');
  });

  it('uses the Gemini SDK for content and validates the key through Tauri IPC', async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    generateContentMock.mockResolvedValueOnce({ text: 'Done' });
    invokeMock.mockResolvedValueOnce({ valid: true }).mockResolvedValueOnce('my-key');

    const check = await testApiKey('  my-key  ');
    const reply = await generateContent('Ping');

    expect(check).toEqual({ valid: true });
    expect(reply).toBe('Done');
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'gemini_test_api_key', { apiKey: 'my-key' });
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'get_api_key', undefined);
    expect(generateContentMock).toHaveBeenCalledWith({
      model: GEMINI_MODEL,
      contents: 'Ping',
      config: undefined,
    });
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
      'Gemini is temporarily over quota',
    );
    expect(generateContentStreamMock).toHaveBeenCalledTimes(1);
    expect(chunks).toEqual(['Partial']);
  });

  it('tries models in order for quota, missing, and 503 errors, restarting at primary each request', async () => {
    generateContentMock
      .mockRejectedValueOnce(
        Object.assign(new Error('RESOURCE_EXHAUSTED: quota exceeded'), { status: 429 }),
      )
      .mockRejectedValueOnce(Object.assign(new Error('Model not found'), { status: 404 }))
      .mockResolvedValueOnce({ text: 'Fallback answer' });

    await expect(generateContent('Ping')).resolves.toBe('Fallback answer');
    expect(generateContentMock.mock.calls.map(([request]) => request.model)).toEqual([
      ...GEMINI_MODELS,
    ]);

    resetGeminiModelCooldown();
    generateContentStreamMock
      .mockRejectedValueOnce(Object.assign(new Error('Service overloaded (503)'), { status: 503 }))
      .mockResolvedValueOnce(
        (async function* () {
          yield { text: 'Stream fallback' };
        })(),
      );

    const chunks: string[] = [];
    await expect(generateContentStream('Hello', (chunk) => chunks.push(chunk))).resolves.toBe(
      'Stream fallback',
    );
    expect(generateContentStreamMock.mock.calls.map(([request]) => request.model)).toEqual([
      GEMINI_MODELS[0],
      GEMINI_MODELS[1],
    ]);
    expect(chunks).toEqual(['Stream fallback']);
  });

  it('parks a quota-refused chat model, skips it, and retries it after cooldown', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    generateContentMock
      .mockRejectedValueOnce(
        Object.assign(new Error('RESOURCE_EXHAUSTED'), {
          status: 429,
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateContentRequestsPerMinutePerProject' }],
            },
            {
              '@type': 'type.googleapis.com/google.rpc.RetryInfo',
              retryDelay: '60s',
            },
          ],
        }),
      )
      .mockResolvedValueOnce({ text: 'Fallback' })
      .mockResolvedValueOnce({ text: 'Blocked skip' })
      .mockResolvedValueOnce({ text: 'After cooldown' });

    await expect(generateContent('first')).resolves.toBe('Fallback');
    await expect(generateContent('second')).resolves.toBe('Blocked skip');
    expect(generateContentMock.mock.calls.map(([request]) => request.model)).toEqual([
      GEMINI_MODELS[0],
      GEMINI_MODELS[1],
      GEMINI_MODELS[1],
    ]);

    vi.setSystemTime(new Date('2026-12-17T10:01:00Z'));
    await expect(generateContent('third')).resolves.toBe('After cooldown');
    expect(generateContentMock.mock.calls.at(-1)?.[0].model).toBe(GEMINI_MODELS[0]);
  });

  it('preserves REST fallback quota details so the next model is used and the blocked model is skipped', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    generateContentMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ text: 'REST fallback answer' })
      .mockResolvedValueOnce({ text: 'Blocked skip' });
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 429,
            message: 'Quota exceeded',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [{ quotaId: 'GenerateContentRequestsPerMinutePerProject' }],
              },
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '60s',
              },
            ],
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    await expect(generateContent('first')).resolves.toBe('REST fallback answer');
    await expect(generateContent('second')).resolves.toBe('Blocked skip');
    expect(generateContentMock.mock.calls.map(([request]) => request.model)).toEqual([
      GEMINI_MODELS[0],
      GEMINI_MODELS[1],
      GEMINI_MODELS[1],
    ]);
  });

  it('reports a clear error without the API key when every chat model is blocked', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    generateContentMock.mockRejectedValue(
      Object.assign(new Error('RESOURCE_EXHAUSTED'), {
        status: 429,
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{ quotaId: 'GenerateContentRequestsPerMinutePerProject' }],
          },
        ],
      }),
    );

    await expect(generateContent('block every model')).rejects.toThrow(
      'Gemini is temporarily over quota',
    );
    const callsAfterFirst = generateContentMock.mock.calls.length;
    const error = await generateContent('already blocked').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(
      'All configured Gemini models are temporarily unavailable',
    );
    expect((error as Error).message).not.toContain('test-key');
    expect(generateContentMock).toHaveBeenCalledTimes(callsAfterFirst);
  });

  describe('abort signal (optional 5th argument)', () => {
    it('passes abortSignal in config only when a signal is supplied', async () => {
      const ctrl = new AbortController();
      await generateContentStream('hi', () => {}, 'be brief', [], ctrl.signal);
      expect(generateContentStreamMock).toHaveBeenCalledWith(
        expect.objectContaining({
          config: { systemInstruction: 'be brief', abortSignal: ctrl.signal },
        }),
      );
    });

    it('throws AbortError without calling Gemini when already aborted', async () => {
      const ctrl = new AbortController();
      ctrl.abort();
      await expect(
        generateContentStream('hi', () => {}, undefined, [], ctrl.signal),
      ).rejects.toMatchObject({
        name: 'AbortError',
      });
      expect(generateContentStreamMock).not.toHaveBeenCalled();
    });

    it('stops mid-stream, drops late chunks, and does not rotate models or fall back', async () => {
      const ctrl = new AbortController();
      generateContentStreamMock.mockResolvedValue(
        (async function* () {
          yield { text: 'one' };
          ctrl.abort();
          yield { text: 'late' };
        })(),
      );
      globalThis.fetch = vi.fn() as unknown as typeof fetch;
      const chunks: string[] = [];
      await expect(
        generateContentStream('hi', (c) => chunks.push(c), undefined, [], ctrl.signal),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(chunks).toEqual(['one']);
      expect(generateContentStreamMock).toHaveBeenCalledTimes(1);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('an abort-caused fetch error does not trigger the REST fallback or the next model', async () => {
      const ctrl = new AbortController();
      generateContentStreamMock.mockImplementation(async () => {
        ctrl.abort();
        throw new Error('Failed to fetch');
      });
      globalThis.fetch = vi.fn() as unknown as typeof fetch;
      await expect(
        generateContentStream('hi', () => {}, undefined, [], ctrl.signal),
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(generateContentStreamMock).toHaveBeenCalledTimes(1);
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });
  });

  describe('minimalThinking option', () => {
    it('uses MINIMAL on flash-lite and LOW when falling back to 3.8-flash', async () => {
      generateContentStreamMock
        .mockRejectedValueOnce(Object.assign(new Error('quota'), { status: 429 }))
        .mockRejectedValueOnce(Object.assign(new Error('quota'), { status: 429 }))
        .mockResolvedValueOnce(
          (async function* () {
            yield { text: 'fast reply' };
          })(),
        );

      const reply = await generateContentStream('hi', () => {}, 'Phone', [], undefined, {
        minimalThinking: true,
      });

      expect(reply).toBe('fast reply');
      expect(generateContentStreamMock.mock.calls[0][0].config.thinkingConfig).toEqual({
        thinkingLevel: 'MINIMAL',
      });
      expect(generateContentStreamMock.mock.calls[1][0].config.thinkingConfig).toEqual({
        thinkingLevel: 'MINIMAL',
      });
      expect(generateContentStreamMock.mock.calls[2][0].config.thinkingConfig).toEqual({
        thinkingLevel: 'LOW',
      });
    });

    it('opts into LOW thinking with thought parts without changing the model rotation', async () => {
      generateContentStreamMock.mockResolvedValueOnce(
        (async function* () {
          yield {
            candidates: [
              {
                content: {
                  parts: [{ text: 'Hello' }, { text: ' again' }],
                },
              },
            ],
          };
        })(),
      );
      const chunks: string[] = [];
      await generateContentStream('hi', (chunk) => chunks.push(chunk), undefined, [], undefined, {
        thinking: { level: 'LOW', includeThoughts: true },
      });

      expect(generateContentStreamMock).toHaveBeenCalledTimes(1);
      expect(generateContentStreamMock.mock.calls[0][0].model).toBe(GEMINI_MODELS[0]);
      expect(generateContentStreamMock.mock.calls[0][0].config.thinkingConfig).toEqual({
        thinkingLevel: 'LOW',
        includeThoughts: true,
      });
      expect(chunks).toEqual(['Hello', ' again']);
    });

    it('splits SDK thought parts and clears them when rotating before answer text', async () => {
      generateContentStreamMock
        .mockResolvedValueOnce(
          (async function* () {
            yield {
              text: 'must not leak',
              candidates: [{ content: { parts: [{ text: 'first thought', thought: true }] } }],
            };
            throw Object.assign(new Error('Service unavailable'), { status: 503 });
          })(),
        )
        .mockResolvedValueOnce(
          (async function* () {
            yield {
              text: 'second thought should not be answer',
              candidates: [
                {
                  content: { parts: [{ text: 'second thought', thought: true }] },
                },
              ],
            };
            throw Object.assign(new Error('Rate limited'), { status: 429 });
          })(),
        )
        .mockResolvedValueOnce(
          (async function* () {
            yield {
              candidates: [{ content: { parts: [{ text: 'answer' }] } }],
            };
          })(),
        );

      const chunks: string[] = [];
      const thoughts: string[] = [];
      const answer = await generateContentStream(
        'hi',
        (chunk) => chunks.push(chunk),
        undefined,
        [],
        undefined,
        {
          thinking: { level: 'LOW', includeThoughts: true },
          onThought: (chunk) => thoughts.push(chunk),
        },
      );

      expect(generateContentStreamMock.mock.calls.map(([request]) => request.model)).toEqual([
        GEMINI_MODELS[0],
        GEMINI_MODELS[1],
        GEMINI_MODELS[2],
      ]);
      expect(thoughts).toEqual(['first thought', '', 'second thought', '']);
      expect(chunks).toEqual(['answer']);
      expect(answer).toBe('answer');
    });

    it('does not treat SDK aggregate text as answer output when candidate parts are absent', async () => {
      generateContentStreamMock.mockImplementation(async () =>
        (async function* () {
          yield { text: 'aggregate thought text' };
          throw Object.assign(new Error('Service unavailable'), { status: 503 });
        })(),
      );

      const chunks: string[] = [];
      const thoughts: string[] = [];
      await expect(
        generateContentStream('hi', (chunk) => chunks.push(chunk), undefined, [], undefined, {
          thinking: { level: 'LOW', includeThoughts: true },
          onThought: (chunk) => thoughts.push(chunk),
        }),
      ).rejects.toThrow();

      expect(chunks).toEqual([]);
      expect(thoughts).toEqual([]);
      expect(generateContentStreamMock).toHaveBeenCalledTimes(GEMINI_MODELS.length);
    });
  });
});
