import { describe, expect, it, vi } from 'vitest';
import {
  createDirectAudio,
  createTranscriptSplitter,
  DirectAudioError,
  DIRECT_AUDIO_PROMPT_SUFFIX,
  type DirectAudioSend,
} from '../directAudio';

function splitAll(chunks: string[]) {
  const out = { transcript: [] as string[], answer: '' };
  const s = createTranscriptSplitter({
    onTranscript: (t) => out.transcript.push(t),
    onAnswer: (c) => (out.answer += c),
  });
  chunks.forEach((c) => s.push(c));
  s.finish();
  return out;
}

describe('createTranscriptSplitter', () => {
  it('splits the U: line from the answer even when chunks cut mid-token', () => {
    const r = splitAll(['U', ': မင်္ဂ', 'လာပါ\nမင်္ဂလာ', 'ပါ ခင်ဗျာ']);
    expect(r.transcript).toEqual(['မင်္ဂလာပါ']);
    expect(r.answer).toBe('မင်္ဂလာပါ ခင်ဗျာ');
  });

  it('keeps everything as the answer when the model ignores the format', () => {
    const r = splitAll(['Hello ', 'there']);
    expect(r.transcript).toEqual([]);
    expect(r.answer).toBe('Hello there');
  });

  it('handles a transcript with no answer', () => {
    const r = splitAll(['U: hi']);
    expect(r.transcript).toEqual(['hi']);
    expect(r.answer).toBe('');
  });

  it('passes later chunks straight through', () => {
    const r = splitAll(['U: a\nb', ' c', ' d']);
    expect(r.answer).toBe('b c d');
  });
});

describe('createDirectAudio', () => {
  const pcm = new Float32Array(16000).fill(0.1);
  const base = (send: DirectAudioSend, ms = 50) =>
    createDirectAudio({ send, firstTokenTimeoutMs: ms });
  const req = (over = {}) => ({
    pcm,
    rate: 16000,
    history: [],
    systemPrompt: 'sys',
    onTranscript: vi.fn(),
    onAnswer: vi.fn(),
    ...over,
  });

  it('sends one audio/wav request and returns transcript + answer', async () => {
    const send = vi.fn<DirectAudioSend>(async (_m, onChunk, _h, o) => {
      expect(o.audio.mimeType).toBe('audio/wav');
      expect(o.audio.data.length).toBeGreaterThan(100);
      expect(o.systemPrompt).toBe('sys' + DIRECT_AUDIO_PROMPT_SUFFIX);
      onChunk('U: hello\nHi!');
    });
    const r = req();
    await base(send).ask(r);
    expect(send).toHaveBeenCalledTimes(1);
    expect(r.onTranscript).toHaveBeenCalledWith('hello');
    expect(r.onAnswer).toHaveBeenCalledWith('Hi!');
  });

  it('times out before the first token and reports a fallback-able error', async () => {
    const send: DirectAudioSend = (_m, _c, _h, o) =>
      new Promise((_, reject) =>
        o.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
      );
    const err = await base(send, 20)
      .ask(req())
      .catch((e) => e);
    expect(err).toBeInstanceOf(DirectAudioError);
    expect(err.kind).toBe('timeout');
    expect(err.answerStarted).toBe(false);
  });

  it('marks answerStarted when the stream fails after answer text', async () => {
    const send: DirectAudioSend = async (_m, onChunk) => {
      onChunk('U: x\nPartial');
      throw new Error('boom');
    };
    const err = await base(send)
      .ask(req())
      .catch((e) => e);
    expect(err.answerStarted).toBe(true);
  });

  it('stops offering direct audio after 2 failures in a row, and recovers on reset', async () => {
    const send: DirectAudioSend = async () => {
      throw new Error('net');
    };
    const d = base(send);
    await d.ask(req()).catch(() => {});
    expect(d.available(1)).toBe(true);
    await d.ask(req()).catch(() => {});
    expect(d.available(1)).toBe(false);
    d.reset();
    expect(d.available(1)).toBe(true);
  });

  it('does not count a user abort as a failure and rethrows it', async () => {
    const user = new AbortController();
    const send: DirectAudioSend = (_m, _c, _h, o) =>
      new Promise((_, reject) => {
        if (o.signal.aborted) reject(new Error('x'));
        o.signal.addEventListener('abort', () => reject(new Error('x')), { once: true });
      });
    const d = base(send, 1000);
    const p = d.ask(req({ signal: user.signal }));
    user.abort();
    await expect(p).rejects.toThrow();
    await d.ask(req({ signal: user.signal })).catch(() => {});
    expect(d.available(1)).toBe(true);
  });

  it('is unavailable for very short or very long audio', () => {
    const d = base(vi.fn());
    expect(d.available(0.1)).toBe(false);
    expect(d.available(30)).toBe(false);
  });
});
