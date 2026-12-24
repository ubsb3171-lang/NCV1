import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDirectAudio, type DirectGenerate } from '../directAudio';
import { voiceSettings } from '$lib/features/settings/stores/voiceSettingsStore.svelte';

function streamOf(...texts: string[]): AsyncIterable<{ text?: string }> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const text of texts) yield { text };
    },
  };
}

describe('directAudio', () => {
  beforeEach(() => voiceSettings.setSttMode('cloud'));
  afterEach(() => voiceSettings.setSttMode('cloud'));

  it('uses local STT immediately when Local is selected', async () => {
    voiceSettings.setSttMode('local');
    const generate = vi.fn<DirectGenerate>();
    const local = vi.fn().mockResolvedValue({
      transcript: 'local',
      answer: 'fallback',
      source: 'local',
    });
    const direct = createDirectAudio({ generate, local });

    await expect(direct.answer(new Float32Array(16000).fill(0.2), 16000)).resolves.toMatchObject({
      transcript: 'local',
      source: 'local',
    });
    expect(generate).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalledTimes(1);
  });

  it('splits a streamed U:/A: response and emits transcript and answer chunks', async () => {
    const generate = vi
      .fn<DirectGenerate>()
      .mockResolvedValue(streamOf('U: hello', '\nA: Hi ', 'there'));
    const onTranscript = vi.fn();
    const onAnswer = vi.fn();
    const direct = createDirectAudio({
      generate,
      local: vi.fn(),
    });

    await expect(
      direct.answer(new Float32Array(16000).fill(0.2), 16000, {
        callbacks: { onTranscript, onAnswer },
      }),
    ).resolves.toEqual({ transcript: 'hello', answer: 'Hi there', source: 'cloud' });
    expect(onTranscript).toHaveBeenCalledWith('hello');
    expect(onAnswer.mock.calls.map(([text]) => text).join('')).toBe('Hi there');
    expect(JSON.stringify(generate.mock.calls[0][0].contents)).toContain(
      'keep English words, names, and technical terms in standard English spelling',
    );
  });

  it('does not speak an answer when the transcript callback drops it as echo', async () => {
    const generate = vi
      .fn<DirectGenerate>()
      .mockResolvedValue(streamOf('U: Nova echo', '\nA: echoed answer'));
    const onAnswer = vi.fn();
    const direct = createDirectAudio({
      generate,
      local: vi.fn(),
    });

    await expect(
      direct.answer(pcm(), 16000, {
        callbacks: {
          onTranscript: () => '',
          onAnswer,
        },
      }),
    ).resolves.toEqual({ transcript: '', answer: '', source: 'cloud' });
    expect(onAnswer).not.toHaveBeenCalled();
  });

  const pcm = () => new Float32Array(16000).fill(0.2);
  const localResult = { transcript: 'local', answer: 'fallback', source: 'local' as const };
  const quotaError = () => Object.assign(new Error('quota'), { status: 429 });

  it('ignores an echoed copy of the format instructions and uses the real U:/A: lines', async () => {
    const generate = vi
      .fn<DirectGenerate>()
      .mockResolvedValue(
        streamOf(
          'Return exactly two lines in this format:\nU: <transcript>\nA: <answer>\n',
          'U: hello\nA: Hi there',
        ),
      );
    const onAnswer = vi.fn();
    const direct = createDirectAudio({ generate, local: vi.fn() });

    await expect(
      direct.answer(new Float32Array(16000).fill(0.2), 16000, { callbacks: { onAnswer } }),
    ).resolves.toEqual({ transcript: 'hello', answer: 'Hi there', source: 'cloud' });
    expect(onAnswer.mock.calls.map(([text]) => text).join('')).toBe('Hi there');
  });

  it('answers locally when the model only echoes the instructions as the "transcript"', async () => {
    const generate = vi
      .fn<DirectGenerate>()
      .mockResolvedValue(
        streamOf(
          'U: Transcribe the speech in its original language. Return exactly two lines in this format:\n',
          'U: <transcript>\n<answer>00:00:15\nA: junk',
        ),
      );
    const local = vi.fn().mockResolvedValue({ transcript: 'local', answer: 'ok', source: 'local' });
    const onAnswer = vi.fn();
    const direct = createDirectAudio({ generate, local });

    await expect(
      direct.answer(new Float32Array(16000).fill(0.2), 16000, { callbacks: { onAnswer } }),
    ).resolves.toMatchObject({ source: 'local' });
    expect(onAnswer).not.toHaveBeenCalledWith(expect.stringContaining('junk'));
  });

  it('answers the turn locally on the first cloud failure instead of losing it', async () => {
    const generate = vi.fn<DirectGenerate>().mockRejectedValue(new Error('cloud failed'));
    const local = vi.fn().mockResolvedValue(localResult);
    const direct = createDirectAudio({ generate, local });

    await expect(direct.answer(pcm(), 16000)).resolves.toMatchObject({
      transcript: 'local',
      source: 'local',
      note: expect.stringContaining('local STT'),
    });
    expect(local).toHaveBeenCalledTimes(1);
  });

  it('rotates to the next flash-lite model on quota and parks the failed one', async () => {
    const generate = vi
      .fn<DirectGenerate>()
      .mockRejectedValueOnce(quotaError())
      .mockResolvedValue(streamOf('U: ok\nA: answer'));
    const local = vi.fn();
    const direct = createDirectAudio({ generate, local });

    await expect(direct.answer(pcm(), 16000)).resolves.toMatchObject({ source: 'cloud' });
    await expect(direct.answer(pcm(), 16000)).resolves.toMatchObject({ source: 'cloud' });

    const models = generate.mock.calls.map(([request]) => request.model);
    expect(models).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.1-flash-lite',
    ]);
    expect(local).not.toHaveBeenCalled();
  });

  it('never sends direct audio to a model that cannot use minimal thinking', async () => {
    const generate = vi.fn<DirectGenerate>().mockRejectedValue(quotaError());
    const direct = createDirectAudio({ generate, local: vi.fn().mockResolvedValue(localResult) });

    await direct.answer(pcm(), 16000);

    const models = generate.mock.calls.map(([request]) => request.model);
    expect(models).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  });

  it('skips the cloud after two failed turns and retries once the breaker expires', async () => {
    vi.useFakeTimers();
    try {
      const generate = vi.fn<DirectGenerate>().mockRejectedValue(new Error('down'));
      const local = vi.fn().mockResolvedValue(localResult);
      const direct = createDirectAudio({ generate, local });

      await direct.answer(pcm(), 16000);
      await direct.answer(pcm(), 16000);
      expect(generate).toHaveBeenCalledTimes(2);

      await direct.answer(pcm(), 16000);
      expect(generate).toHaveBeenCalledTimes(2);
      expect(local).toHaveBeenCalledTimes(3);

      await vi.advanceTimersByTimeAsync(61_000);
      generate.mockResolvedValue(streamOf('U: back\nA: online'));
      await expect(direct.answer(pcm(), 16000)).resolves.toMatchObject({ source: 'cloud' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('resets the failure count after a cloud success', async () => {
    const generate = vi
      .fn<DirectGenerate>()
      .mockRejectedValueOnce(new Error('one'))
      .mockResolvedValueOnce(streamOf('U: ok\nA: answer'))
      .mockRejectedValueOnce(new Error('two'))
      .mockResolvedValueOnce(streamOf('U: ok\nA: answer'));
    const direct = createDirectAudio({ generate, local: vi.fn().mockResolvedValue(localResult) });

    await direct.answer(pcm(), 16000); // fails -> local
    await direct.answer(pcm(), 16000); // cloud ok, resets
    await direct.answer(pcm(), 16000); // fails -> local, only one failure so far
    await expect(direct.answer(pcm(), 16000)).resolves.toMatchObject({ source: 'cloud' });
    expect(generate).toHaveBeenCalledTimes(4);
  });

  it('does not repeat speech: a failure after the answer started is not answered locally', async () => {
    const stream: AsyncIterable<{ text?: string }> = {
      async *[Symbol.asyncIterator]() {
        yield { text: 'U: hi\nA: Hel' };
        throw new Error('stream died');
      },
    };
    const generate = vi.fn<DirectGenerate>().mockResolvedValue(stream);
    const local = vi.fn();
    const onAnswer = vi.fn();
    const direct = createDirectAudio({ generate, local });

    await expect(direct.answer(pcm(), 16000, { callbacks: { onAnswer } })).rejects.toThrow(
      'stream died',
    );
    expect(onAnswer).toHaveBeenCalledWith('Hel');
    expect(local).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('does not fall back or rotate when the caller aborts', async () => {
    const controller = new AbortController();
    const generate = vi.fn<DirectGenerate>().mockImplementation(async () => {
      controller.abort();
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });
    const local = vi.fn();
    const direct = createDirectAudio({ generate, local });

    await expect(direct.answer(pcm(), 16000, { signal: controller.signal })).rejects.toThrow(
      'aborted',
    );
    expect(local).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('tells the model about the earlier part of a merged message', async () => {
    const generate = vi.fn<DirectGenerate>().mockResolvedValue(streamOf('U: and tomorrow\nA: ok'));
    const direct = createDirectAudio({ generate, local: vi.fn() });

    await direct.answer(pcm(), 16000, { priorText: 'what is the weather today' });

    const contents = generate.mock.calls[0][0].contents as Array<{ text?: string }>;
    expect(contents.some((part) => part.text?.includes('what is the weather today'))).toBe(true);
    const plain = createDirectAudio({ generate, local: vi.fn() });
    await plain.answer(pcm(), 16000);
    expect(generate.mock.calls[1][0].contents).toHaveLength(2);
  });

  it('includes prior conversation history in direct cloud requests', async () => {
    const generate = vi.fn<DirectGenerate>().mockResolvedValue(streamOf('U: why\nA: because'));
    const direct = createDirectAudio({ generate, local: vi.fn() });

    await direct.answer(pcm(), 16000, {
      history: [
        { role: 'user', text: 'first question' },
        { role: 'assistant', text: 'first answer' },
      ],
    });

    expect(generate.mock.calls[0][0].contents).toEqual([
      { role: 'user', parts: [{ text: 'first question' }] },
      { role: 'model', parts: [{ text: 'first answer' }] },
      {
        role: 'user',
        parts: expect.arrayContaining([{ text: expect.stringContaining('Transcribe the speech') }]),
      },
    ]);
  });

  it('uses a minimal-thinking direct request', async () => {
    const generate = vi.fn<DirectGenerate>().mockResolvedValue(streamOf('U: hi\nA: hello'));
    const direct = createDirectAudio({ generate, local: vi.fn() });

    await direct.answer(new Float32Array(16000).fill(0.2), 16000);

    expect(generate.mock.calls[0][0].config.thinkingConfig).toEqual({
      thinkingLevel: 'MINIMAL',
    });
    expect(generate.mock.calls[0][0].model).toBe('gemini-3.5-flash-lite');
  });

  it('times out before the first token and clears the timeout after it arrives', async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const generate = vi.fn<DirectGenerate>().mockImplementation(async (request) => {
        signal = request.config.abortSignal;
        return {
          async *[Symbol.asyncIterator]() {
            yield { text: 'U: hi\nA: hello' };
          },
        };
      });
      const direct = createDirectAudio({ generate, local: vi.fn() });

      await direct.answer(new Float32Array(16000).fill(0.2), 16000);
      await vi.advanceTimersByTimeAsync(8000);
      expect(signal?.aborted).toBe(false);

      const timeoutGenerate = vi.fn<DirectGenerate>().mockImplementation(async (request) => ({
        async *[Symbol.asyncIterator]() {
          await new Promise<void>((resolve) =>
            request.config.abortSignal.addEventListener('abort', () => resolve(), { once: true }),
          );
          throw new Error('first token timeout');
        },
      }));
      const timeoutLocal = vi.fn().mockResolvedValue(localResult);
      const timeoutDirect = createDirectAudio({ generate: timeoutGenerate, local: timeoutLocal });
      const timeoutResult = timeoutDirect.answer(new Float32Array(16000).fill(0.2), 16000);
      const timeoutAssertion = expect(timeoutResult).resolves.toMatchObject({ source: 'local' });
      await vi.advanceTimersByTimeAsync(8000);
      await timeoutAssertion;
      // A first-token timeout answers locally; it does not spend another 8 s on the next model.
      expect(timeoutGenerate).toHaveBeenCalledTimes(1);
      expect(timeoutLocal).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
