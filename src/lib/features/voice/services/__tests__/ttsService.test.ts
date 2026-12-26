import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

class FakeSource {
  buffer: { duration: number } | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stopped = false;
  connect = vi.fn();
  start(at: number) {
    this.startedAt = at;
  }
  stop() {
    this.stopped = true;
    this.onended?.();
  }
}

const sources: FakeSource[] = [];
const gainNode = {
  gain: {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  },
  connect: vi.fn(),
  disconnect: vi.fn(),
};
const compressor = {
  threshold: { value: 0 },
  knee: { value: 0 },
  ratio: { value: 0 },
  attack: { value: 0 },
  release: { value: 0 },
  connect: vi.fn(),
  disconnect: vi.fn(),
};

const contextOptions: Array<AudioContextOptions | undefined> = [];

class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  constructor(options?: AudioContextOptions) {
    contextOptions.push(options);
  }
  resume = async () => {};
  createBuffer(_c: number, length: number, rate: number) {
    return { duration: length / rate, copyToChannel: vi.fn() };
  }
  createBufferSource() {
    const s = new FakeSource();
    sources.push(s);
    return s;
  }
  createGain() {
    return gainNode;
  }
  createDynamicsCompressor() {
    return compressor;
  }
}

/** [u32 sampleRate][u32 skipped][f32 PCM] — 1 second at 10 Hz sample rate for easy math */
function wav(seconds = 1): ArrayBuffer {
  const rate = 10;
  const buf = new ArrayBuffer(8 + rate * seconds * 4);
  new DataView(buf).setUint32(0, rate, true);
  return buf;
}

async function loadTts() {
  vi.resetModules();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  (globalThis as unknown as Record<string, unknown>).AudioContext = FakeAudioContext;
  return (await import('../ttsService')).tts;
}

const flushMicrotasks = () => new Promise((r) => setTimeout(r, 0));

describe('ttsService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('normalizes Burmese spacing and control characters before synthesis', async () => {
    vi.resetModules();
    const { normalizeTtsText } = await import('../ttsService');
    expect(normalizeTtsText('စက်ရ \u103bပ်\u0000 သို့မဟုတ် AI')).toBe('စက်ရ\u103bပ် သို့မဟုတ် AI');
  });
  beforeEach(() => {
    sources.length = 0;
    contextOptions.length = 0;
    invokeMock.mockReset();
    invokeMock.mockImplementation(async () => wav());
    gainNode.gain.linearRampToValueAtTime.mockClear();
    gainNode.connect.mockClear();
    gainNode.disconnect.mockClear();
    compressor.connect.mockClear();
    compressor.disconnect.mockClear();
  });

  it('synthesizes the next sentence while the previous one is still playing', async () => {
    const tts = await loadTts();
    tts.push('One. Two. Three.');
    void tts.flush();
    await flushMicrotasks();
    // No source has ended (nothing "played" yet) but every sentence is already synthesized + scheduled.
    expect(invokeMock).toHaveBeenCalledTimes(3);
    expect(sources).toHaveLength(3);
    expect(sources.map((s) => s.startedAt)).toEqual([0, 1, 2]);
    tts.stop();
  });

  it('counts queued synthesis work as non-idle before synthesis starts', async () => {
    const tts = await loadTts();
    tts.push('One. Two.');
    expect(tts.isQueueIdle).toBe(false);
    tts.stop();
    expect(tts.isQueueIdle).toBe(true);
  });

  it('flush resolves only after the last scheduled sentence ends', async () => {
    const tts = await loadTts();
    tts.push('One. Two.');
    let done = false;
    const p = tts.flush().then(() => (done = true));
    await flushMicrotasks();
    expect(done).toBe(false);
    sources[0].onended?.();
    await flushMicrotasks();
    expect(done).toBe(false);
    sources[1].onended?.();
    await p;
    expect(done).toBe(true);
  });

  it('times out a hung synthesis, discards its late result, and continues the queue', async () => {
    vi.useFakeTimers();
    let resolveLate: ((value: ArrayBuffer) => void) | undefined;
    invokeMock
      .mockImplementationOnce(
        () =>
          new Promise<ArrayBuffer>((resolve) => {
            resolveLate = resolve;
          }),
      )
      .mockResolvedValueOnce(wav());
    const tts = await loadTts();
    const onError = vi.fn();
    const lifecycle: string[] = [];
    tts.onError = onError;
    tts.onLifecycle = (event) => lifecycle.push(event.type);
    tts.push('One. Two.');
    const flush = tts.flush();

    await vi.advanceTimersByTimeAsync(20_000);
    await Promise.resolve();
    await Promise.resolve();
    resolveLate?.(wav());
    await Promise.resolve();
    await Promise.resolve();

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(1);
    expect(onError).toHaveBeenCalledOnce();
    expect(lifecycle).toContain('synth_timeout');
    expect(lifecycle).toContain('flush_start');
    sources[0].onended?.();
    await flush;
    expect(lifecycle).toContain('flush_end');
    tts.stop();
  });

  it('continues to synthesize later sentences after one sentence errors', async () => {
    invokeMock.mockRejectedValueOnce(new Error('one sentence failed')).mockResolvedValueOnce(wav());
    const tts = await loadTts();
    const onError = vi.fn();
    tts.onError = onError;
    tts.push('One. Two.');
    const flush = tts.flush();
    await flushMicrotasks();

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledOnce();
    expect(sources).toHaveLength(1);
    sources[0].onended?.();
    await flush;
    tts.stop();
  });

  it('emits start/end events per sentence with the sentence text', async () => {
    const tts = await loadTts();
    const events: string[] = [];
    tts.onSentence = (e) => events.push(`${e.type}:${e.index}:${e.text.trim()}`);
    tts.push('One. Two.');
    void tts.flush();
    await new Promise((r) => setTimeout(r, 20));
    sources[0].onended?.();
    sources[1].onended?.();
    expect(events).toContain('start:0:One.');
    expect(events).toContain('end:0:One.');
    expect(events).toContain('end:1:Two.');
    tts.stop();
  });

  it('stop() halts every source, resolves a pending flush and emits no more events', async () => {
    const tts = await loadTts();
    const onSentence = vi.fn();
    tts.onSentence = onSentence;
    tts.push('One. Two.');
    const p = tts.flush();
    await flushMicrotasks();
    tts.stop();
    await p;
    expect(sources.every((s) => s.stopped)).toBe(true);
    expect(onSentence).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'end' }));
  });

  it('reports whether scheduled playback is active', async () => {
    const tts = await loadTts();
    tts.push('One.');
    void tts.flush();
    await flushMicrotasks();
    expect(tts.isSpeaking).toBe(true);
    tts.stop();
    expect(tts.isSpeaking).toBe(false);
  });

  it('setVolume ramps the master gain and stop() restores full volume', async () => {
    const tts = await loadTts();
    tts.push('One.');
    void tts.flush();
    await flushMicrotasks();
    tts.setVolume(0.25, 100);
    expect(gainNode.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.25, 0.1);
    tts.stop();
    expect(gainNode.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 0);
  });

  it('setGain supports smart boost values without changing classic clamp', async () => {
    const tts = await loadTts();
    tts.push('One.');
    void tts.flush();
    await flushMicrotasks();
    tts.setGain(1.3, 80);
    expect(gainNode.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1.3, 0.08);
    tts.setVolume(1.8, 100);
    expect(gainNode.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1, 0.1);
    tts.stop();
  });

  it('reports the current gain for ducking restore', async () => {
    const tts = await loadTts();
    tts.push('One.');
    void tts.flush();
    await flushMicrotasks();
    tts.setGain(1.15, 80);
    expect(tts.currentGain).toBe(1.15);
    tts.stop();
  });

  it('stopSession only cancels the matching TTS session and never a newer session', async () => {
    const tts = await loadTts();
    tts.push('First answer.');
    void tts.flush();
    await flushMicrotasks();
    const firstSession = tts.sessionId;

    tts.stop();
    tts.push('Second answer.');
    void tts.flush();
    await flushMicrotasks();
    const secondSession = tts.sessionId;

    expect(secondSession).not.toBe(firstSession);
    expect(tts.stopSession(firstSession)).toBe(false);
    expect(tts.isSpeaking).toBe(true);
    expect(tts.stopSession(secondSession)).toBe(true);
    expect(tts.isSpeaking).toBe(false);
  });

  it('keeps classic playback on the direct destination graph', async () => {
    const tts = await loadTts();
    tts.push('One.');
    void tts.flush();
    await flushMicrotasks();
    tts.setVolume(0.25, 100);
    expect(gainNode.disconnect).not.toHaveBeenCalled();
    expect(gainNode.connect).toHaveBeenLastCalledWith({}); // destination
    tts.stop();
  });

  it('adds the limiter only for smart gain above one', async () => {
    const tts = await loadTts();
    tts.push('One.');
    void tts.flush();
    await flushMicrotasks();
    tts.setGain(1.15, 80);
    expect(gainNode.connect).toHaveBeenLastCalledWith(compressor);
    expect(compressor.connect).toHaveBeenCalledWith({});
    tts.stop();
  });

  it('splits the first clause at a comma before the sentence ends and matches AudioContext sampleRate', async () => {
    const tts = await loadTts();
    tts.push('This is a fairly long opening clause, and it continues on');
    await flushMicrotasks();
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('tts_synthesize', {
      text: 'This is a fairly long opening clause,',
      turnKey: expect.any(String),
    });
    expect(contextOptions[0]).toEqual({ sampleRate: 10 });
    tts.push(' until the end.');
    void tts.flush();
    await flushMicrotasks();
    expect(invokeMock).toHaveBeenCalledTimes(2);
    tts.stop();
  });

  it('reports a desktop-only error in a plain browser', async () => {
    vi.resetModules();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    const { tts } = await import('../ttsService');
    const onError = vi.fn();
    tts.onError = onError;
    tts.push('Hello.');
    void tts.flush();
    expect(onError).toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('uses AudioWorklet ring-buffer playback when available and cancels Rust TTS on stop()', async () => {
    vi.resetModules();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const addModule = vi.fn().mockResolvedValue(undefined);
    const posted: Array<{ type: string; id?: number }> = [];
    const ports: Array<{
      onmessage: ((e: { data: { type: 'start' | 'end'; id: number } }) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
    }> = [];

    class WorkletAudioContext extends FakeAudioContext {
      audioWorklet = { addModule };
    }
    class FakeWorkletNode {
      port = {
        onmessage: null as ((e: { data: { type: 'start' | 'end'; id: number } }) => void) | null,
        postMessage: vi.fn((msg: { type: string; id?: number }) => posted.push(msg)),
      };
      connect = vi.fn();
      constructor() {
        ports.push(this.port);
      }
    }

    (globalThis as unknown as Record<string, unknown>).AudioContext = WorkletAudioContext;
    (globalThis as unknown as Record<string, unknown>).AudioWorkletNode = FakeWorkletNode;

    const { tts } = await import('../ttsService');
    const events: string[] = [];
    tts.onSentence = (e) => events.push(`${e.type}:${e.index}`);
    tts.push('One.');
    const flushPromise = tts.flush();
    await flushMicrotasks();

    expect(addModule).toHaveBeenCalledWith('/worklets/playback.js');
    const enqueueMsg = posted.find((m) => m.type === 'enqueue');
    expect(enqueueMsg).toBeDefined();

    ports[0]?.onmessage?.({ data: { type: 'start', id: enqueueMsg!.id! } });
    ports[0]?.onmessage?.({ data: { type: 'end', id: enqueueMsg!.id! } });
    await flushPromise;
    expect(events).toEqual(['start:0', 'end:0']);

    tts.stop();
    await flushMicrotasks();
    expect(posted.some((m) => m.type === 'clear')).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('tts_cancel', { turnKey: expect.any(String) });
    delete (globalThis as unknown as Record<string, unknown>).AudioWorkletNode;
  });

  it('resolves flush and clears worklet state when the final end message is lost', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const addModule = vi.fn().mockResolvedValue(undefined);
    const ports: Array<{
      onmessage: ((e: { data: { type: 'start' | 'end'; id: number } }) => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
    }> = [];
    class WorkletAudioContext extends FakeAudioContext {
      audioWorklet = { addModule };
    }
    class FakeWorkletNode {
      port = {
        onmessage: null as ((e: { data: { type: 'start' | 'end'; id: number } }) => void) | null,
        postMessage: vi.fn(),
      };
      connect = vi.fn();
      constructor() {
        ports.push(this.port);
      }
    }
    (globalThis as unknown as Record<string, unknown>).AudioContext = WorkletAudioContext;
    (globalThis as unknown as Record<string, unknown>).AudioWorkletNode = FakeWorkletNode;
    const { tts } = await import('../ttsService');
    tts.push('One.');
    const flush = tts.flush();
    await vi.advanceTimersByTimeAsync(3_000);
    await flush;

    expect(tts.isSpeaking).toBe(false);
    expect(ports[0]?.postMessage).toHaveBeenCalledWith({ type: 'clear' });
    tts.stop();
    delete (globalThis as unknown as Record<string, unknown>).AudioWorkletNode;
  });
});
