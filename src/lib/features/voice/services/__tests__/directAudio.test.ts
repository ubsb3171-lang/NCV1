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

    await expect(
      direct.answer(new Float32Array(16000).fill(0.2), 16000),
    ).resolves.toMatchObject({ transcript: 'local', source: 'local' });
    expect(generate).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalledTimes(1);
  });

  it('splits a streamed U:/A: response and emits transcript and answer chunks', async () => {
    const generate = vi.fn<DirectGenerate>().mockResolvedValue(
      streamOf('U: hello', '\nA: Hi ', 'there'),
    );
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
  });

  it('uses local fallback only after two consecutive cloud failures', async () => {
    const generate = vi.fn<DirectGenerate>().mockRejectedValue(new Error('cloud failed'));
    const local = vi.fn().mockResolvedValue({
      transcript: 'local',
      answer: 'fallback',
      source: 'local',
    });
    const direct = createDirectAudio({ generate, local });
    const pcm = new Float32Array(16000).fill(0.2);

    await expect(direct.answer(pcm, 16000)).rejects.toThrow('cloud failed');
    await expect(direct.answer(pcm, 16000)).resolves.toMatchObject({
      transcript: 'local',
      source: 'local',
    });
    expect(local).toHaveBeenCalledTimes(1);
  });

  it('resets consecutive failures after a cloud success', async () => {
    const generate = vi
      .fn<DirectGenerate>()
      .mockRejectedValueOnce(new Error('one'))
      .mockResolvedValueOnce(streamOf('U: ok\nA: answer'))
      .mockRejectedValueOnce(new Error('two'));
    const local = vi.fn();
    const direct = createDirectAudio({ generate, local });
    const pcm = new Float32Array(16000).fill(0.2);

    await expect(direct.answer(pcm, 16000)).rejects.toThrow('one');
    await expect(direct.answer(pcm, 16000)).resolves.toMatchObject({ source: 'cloud' });
    await expect(direct.answer(pcm, 16000)).rejects.toThrow('two');
    expect(local).not.toHaveBeenCalled();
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
      const timeoutDirect = createDirectAudio({ generate: timeoutGenerate, local: vi.fn() });
      const timeoutResult = timeoutDirect.answer(new Float32Array(16000).fill(0.2), 16000);
      const timeoutAssertion = expect(timeoutResult).rejects.toThrow('first token timeout');
      await vi.advanceTimersByTimeAsync(8000);
      await timeoutAssertion;
    } finally {
      vi.useRealTimers();
    }
  });
});
