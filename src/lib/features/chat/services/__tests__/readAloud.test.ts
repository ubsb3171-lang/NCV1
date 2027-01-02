import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const tts = {
    onError: vi.fn(),
    isSpeaking: false,
    sessionId: 10,
    stop: vi.fn(),
    stopSession: vi.fn(),
    push: vi.fn(),
    flush: vi.fn(),
  };
  return { tts };
});

vi.mock('$lib/features/voice/services/ttsService', () => ({ tts: mocks.tts }));

import { prepareChatTtsText, readAloud } from '$lib/features/chat/services/readAloud.svelte';
import { uiState } from '$lib/stores/uiStore.svelte';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('prepareChatTtsText', () => {
  it('keeps speech words and removes code, table, display math, images, HTML and URLs', () => {
    const markdown = [
      '```js',
      'const hidden = true;',
      '```',
      '',
      '| A | B |',
      '| --- | --- |',
      '| hidden | table |',
      '',
      '$$',
      'x + y',
      '$$',
      '',
      '![hidden image](https://example.com/image.png)',
      '<div>hidden html</div>',
      '',
      '`inline code` and [link text](https://example.com)',
      '',
      'https://example.com www.example.com mailto:user@example.com app.css 2.5',
    ].join('\n');

    expect(prepareChatTtsText(markdown)).toBe('inline code and link text\napp.css 2.5');
  });

  it('does not strip $$ inside code and keeps inline code words', () => {
    const markdown = ['```text', '$$keep$$', '```', '', '`$$inline$$`'].join('\n');
    expect(prepareChatTtsText(markdown)).toBe('$$inline$$');
  });

  it('handles Burmese, English, mixed text and numbers', () => {
    expect(prepareChatTtsText('မင်္ဂလာပါ။ Hello Nova. 2027 ခုနှစ်')).toBe(
      'မင်္ဂလာပါ။ Hello Nova. 2027 ခုနှစ်',
    );
  });

  it('returns over 2000 characters for the TTS chunker', () => {
    const text = 'A'.repeat(2100);
    expect(prepareChatTtsText(text)).toBe(text);
  });
});

describe('readAloud', () => {
  beforeEach(() => {
    readAloud.stop();
    vi.clearAllMocks();
    uiState.isVoiceCallOpen = false;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    mocks.tts.isSpeaking = false;
    mocks.tts.sessionId = 10;
    mocks.tts.onError = vi.fn();
    mocks.tts.flush.mockResolvedValue(undefined);
  });

  afterEach(() => {
    readAloud.stop();
    uiState.isVoiceCallOpen = false;
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('moves loading to playing and then idle', async () => {
    const flush = deferred<void>();
    mocks.tts.flush.mockReturnValueOnce(flush.promise);
    const promise = readAloud.play(0, 'Answer');

    expect(readAloud.status).toBe('loading');
    mocks.tts.isSpeaking = true;
    await vi.waitFor(() => expect(readAloud.status).toBe('playing'));
    flush.resolve();
    await promise;
    expect(readAloud.status).toBe('idle');
  });

  it('a second message replaces the first playback', async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    mocks.tts.flush.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const firstPromise = readAloud.play(0, 'First');
    const secondPromise = readAloud.play(1, 'Second');

    expect(mocks.tts.stopSession).toHaveBeenCalledWith(10);
    expect(mocks.tts.push).toHaveBeenNthCalledWith(2, 'Second');
    first.resolve();
    second.resolve();
    await Promise.all([firstPromise, secondPromise]);
  });

  it('logs a playback failure through the policy logger without the error message', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = deferred<void>();
    mocks.tts.flush.mockReturnValueOnce(first.promise);
    const promise = readAloud.play(0, 'Answer');
    mocks.tts.onError(new Error('sensitive provider message'));
    expect(errorSpy).toHaveBeenCalledWith('[ERROR] Application error');
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('sensitive provider message');
    first.resolve();
    await promise;
    errorSpy.mockRestore();
  });

  it('current errors stop and show an error notice; ended errors are ignored', async () => {
    const first = deferred<void>();
    mocks.tts.flush.mockReturnValueOnce(first.promise);
    const promise = readAloud.play(0, 'Answer');
    const savedHandler = mocks.tts.onError;
    savedHandler(new Error('failed'));
    expect(readAloud.status).toBe('idle');
    expect(readAloud.notice).toBe('error');
    expect(mocks.tts.stopSession).toHaveBeenCalledWith(10);

    const previous = vi.fn();
    mocks.tts.onError = previous;
    readAloud.stop();
    savedHandler(new Error('late'));
    expect(mocks.tts.onError).toBe(previous);
    first.resolve();
    await promise;
  });

  it('stop during a phone call is a no-op and leaves Phone error handling unchanged', () => {
    const previous = vi.fn();
    mocks.tts.onError = previous;
    uiState.isVoiceCallOpen = true;
    readAloud.stop();
    expect(mocks.tts.onError).toBe(previous);
    expect(mocks.tts.stopSession).not.toHaveBeenCalled();
  });

  it('outside Tauri shows the desktop notice without calling tts', async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    await readAloud.play(0, 'Answer');
    expect(readAloud.notice).toBe('desktop-only');
    expect(mocks.tts.stop).not.toHaveBeenCalled();
    expect(mocks.tts.push).not.toHaveBeenCalled();
  });
});
