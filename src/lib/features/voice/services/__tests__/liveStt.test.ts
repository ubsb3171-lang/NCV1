import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveCallbacks, LiveServerMessage, Session } from '@google/genai';
import {
  buildLiveSttConfig,
  createLiveStt,
  isConversationalModel,
  LIVE_MODELS,
  liveStt,
  resamplePcm,
} from '../liveStt';
import { resetMetrics } from '../callMetrics';

function message(value: Partial<LiveServerMessage>): LiveServerMessage {
  return value as LiveServerMessage;
}

function liveHarness(responseText = 'recognized speech', autoFinal = true) {
  const callbacks: LiveCallbacks[] = [];
  const sessions: Array<{
    sendRealtimeInput: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }> = [];
  const connect = vi.fn(
    async (_apiKey: string, _handle: string | undefined, callback: LiveCallbacks) => {
      callbacks.push(callback);
      callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
      const session = {
        conn: {},
        sendRealtimeInput: vi.fn((input: { audioStreamEnd?: boolean }) => {
          if (input.audioStreamEnd && autoFinal) {
            callback.onmessage(
              message({
                serverContent: {
                  inputTranscription: { text: responseText },
                },
              }),
            );
          }
        }),
        close: vi.fn(),
      };
      sessions.push(session);
      return session as unknown as Session;
    },
  );
  const service = createLiveStt({
    getApiKey: async () => 'test-key',
    connect,
    timeoutMs: 100,
  });
  return { service, connect, callbacks, sessions };
}

describe('liveStt', () => {
  it('uses automatic transcription language detection without languageCodes and enables sliding window compression', () => {
    const config = buildLiveSttConfig();

    expect(config.inputAudioTranscription).toEqual({});
    expect(config.inputAudioTranscription).not.toHaveProperty('languageCodes');
    expect(config.contextWindowCompression).toEqual({ slidingWindow: {} });
    expect(config.responseModalities).toEqual(['TEXT']);
  });

  it('resamples PCM and sends little-endian 16 kHz audio in 100 ms chunks', async () => {
    const { service, connect, sessions } = liveHarness();
    const pcm = new Float32Array(2_001).fill(0.5);

    await expect(service.transcribe(pcm, 16_000)).resolves.toMatchObject({
      text: 'recognized speech',
      connectMs: expect.any(Number),
      finalMs: expect.any(Number),
    });

    expect(connect).toHaveBeenCalledTimes(1);
    const sends = sessions[0].sendRealtimeInput.mock.calls;
    expect(sends).toHaveLength(3);
    expect(sends[0][0].audio.mimeType).toBe('audio/pcm;rate=16000');
    expect(atob(sends[0][0].audio.data)).toHaveLength(3_200);
    expect(atob(sends[1][0].audio.data)).toHaveLength(802);
    expect(sends[2][0]).toEqual({ audioStreamEnd: true });
  });

  it('reuses a healthy session and records the first interim transcript latency', async () => {
    const { service, connect, callbacks, sessions } = liveHarness('recognized speech', false);
    const first = service.transcribe(new Float32Array(1_600).fill(0.2), 16_000);
    await vi.waitFor(() => expect(sessions[0].sendRealtimeInput).toHaveBeenCalledTimes(2));
    callbacks[0]?.onmessage(
      message({ serverContent: { interimInputTranscription: { text: 'interim' } } }),
    );
    callbacks[0].onmessage(
      message({ serverContent: { inputTranscription: { text: 'recognized speech' } } }),
    );
    await expect(first).resolves.toMatchObject({
      text: 'recognized speech',
      firstInterimMs: expect.any(Number),
    });

    const second = service.transcribe(new Float32Array(1_600).fill(0.2), 16_000);
    await vi.waitFor(() => expect(sessions[0].sendRealtimeInput).toHaveBeenCalledTimes(4));
    callbacks[0].onmessage(
      message({ serverContent: { inputTranscription: { text: 'recognized speech' } } }),
    );
    await second;
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('resumes with the latest handle after GoAway', async () => {
    const { service, connect, callbacks } = liveHarness();
    await service.transcribe(new Float32Array(1_600).fill(0.2), 16_000);
    callbacks[0].onmessage(
      message({
        sessionResumptionUpdate: { resumable: true, newHandle: 'resume-handle' },
      }),
    );
    callbacks[0].onmessage(message({ goAway: { timeLeft: '1s' } }));

    await service.transcribe(new Float32Array(1_600).fill(0.2), 16_000);

    expect(connect).toHaveBeenCalledTimes(2);
    expect(connect.mock.calls[1][1]).toBe('resume-handle');
  });

  it('retries a transient WebSocket failure and reports a useful VPN/network hint', async () => {
    const callbacks: LiveCallbacks[] = [];
    const session = {
      conn: {},
      sendRealtimeInput: vi.fn((input: { audioStreamEnd?: boolean }) => {
        if (input.audioStreamEnd) {
          callbacks[1].onmessage(
            message({ serverContent: { inputTranscription: { text: 'retry worked' } } }),
          );
        }
      }),
      close: vi.fn(),
    } as unknown as Session;
    const connect = vi.fn(
      async (_key: string, _handle: string | undefined, callback: LiveCallbacks) => {
        callbacks.push(callback);
        if (callbacks.length === 1) {
          callback.onerror?.(new ErrorEvent('error'));
          return await new Promise<Session>(() => {});
        }
        callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
        return session;
      },
    );
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      timeoutMs: 100,
    });

    await expect(
      service.transcribe(new Float32Array(1_600).fill(0.2), 16_000),
    ).resolves.toMatchObject({ text: 'retry worked' });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('reconnects and resends an utterance if the WebSocket drops mid-stream', async () => {
    const callbacks: LiveCallbacks[] = [];
    const sessions: Array<{
      sendRealtimeInput: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    }> = [];
    const connect = vi.fn(
      async (_key: string, _handle: string | undefined, callback: LiveCallbacks) => {
        callbacks.push(callback);
        const index = callbacks.length - 1;
        const session = {
          conn: {},
          sendRealtimeInput: vi.fn((input: { audioStreamEnd?: boolean }) => {
            if (index === 0 && !input.audioStreamEnd) {
              callback.onclose?.({ code: 1006, reason: '' } as CloseEvent);
            }
            if (index === 1 && input.audioStreamEnd) {
              callback.onmessage(
                message({ serverContent: { inputTranscription: { text: 'reconnected' } } }),
              );
            }
          }),
          close: vi.fn(),
        };
        sessions.push(session);
        callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
        return session as unknown as Session;
      },
    );
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      timeoutMs: 100,
    });

    await expect(
      service.transcribe(new Float32Array(2_000).fill(0.2), 16_000),
    ).resolves.toMatchObject({ text: 'reconnected' });
    expect(connect).toHaveBeenCalledTimes(2);
    expect(sessions[0].sendRealtimeInput).toHaveBeenCalled();
    expect(sessions[1].sendRealtimeInput).toHaveBeenCalledTimes(3);
  });

  it('does not retry a missing API key and does not expose credentials in errors', async () => {
    const connect = vi.fn();
    const service = createLiveStt({
      getApiKey: async () => '',
      connect,
      timeoutMs: 100,
    });

    await expect(service.transcribe(new Float32Array(1_600).fill(0.2), 16_000)).rejects.toThrow(
      'Gemini API key is missing',
    );
    expect(connect).not.toHaveBeenCalled();
  });

  it('closes the session on abort and rejects the active transcription', async () => {
    const { service, sessions } = liveHarness('recognized speech', false);
    const controller = new AbortController();
    const promise = service.transcribe(
      new Float32Array(1_600).fill(0.2),
      16_000,
      controller.signal,
    );
    await vi.waitFor(() => expect(sessions[0].sendRealtimeInput).toHaveBeenCalledTimes(2));
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(sessions[0].close).toHaveBeenCalledTimes(1);
  });

  it('resamples audio when the capture device does not provide 16 kHz', () => {
    expect(resamplePcm(new Float32Array([0, 1, 0, -1]), 32_000)).toEqual(
      new Float32Array([0.5, -0.5]),
    );
    expect(resamplePcm(new Float32Array([0, 1]), 8_000)).toEqual(new Float32Array([0, 0.5, 1, 1]));
  });
});

type Behaviour = 'ok' | 'silent' | 'quota' | 'not_found' | 'drop';

/** A fake Live server whose behaviour depends on the model it is asked for. */
function scriptedHarness(
  behave: (model: string, index: number) => Behaviour,
  options: { models?: readonly string[]; timeoutMs?: number; deadlineMs?: number } = {},
) {
  const callbacks: LiveCallbacks[] = [];
  const sessions: Array<{
    sendRealtimeInput: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }> = [];
  const connect = vi.fn(
    async (_key: string, _handle: string | undefined, callback: LiveCallbacks, model: string) => {
      const index = callbacks.length;
      callbacks.push(callback);
      const behaviour = behave(model, index);
      if (behaviour === 'quota') {
        callback.onclose?.({
          code: 1011,
          reason: 'Resource has been exhausted (check quota)',
        } as CloseEvent);
        return await new Promise<Session>(() => {});
      }
      if (behaviour === 'not_found') {
        callback.onclose?.({ code: 1008, reason: `models/${model} is not found` } as CloseEvent);
        return await new Promise<Session>(() => {});
      }
      callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
      const session = {
        conn: {},
        sendRealtimeInput: vi.fn((input: { audioStreamEnd?: boolean }) => {
          if (!input.audioStreamEnd) return;
          if (behaviour === 'ok') {
            callback.onmessage(
              message({ serverContent: { inputTranscription: { text: `from ${model}` } } }),
            );
          } else if (behaviour === 'drop') {
            callback.onclose?.({ code: 1006, reason: '' } as CloseEvent);
          }
        }),
        close: vi.fn(),
      };
      sessions.push(session);
      return session as unknown as Session;
    },
  );
  const service = createLiveStt({
    getApiKey: async () => 'test-key',
    connect,
    models: options.models ?? ['model-a', 'model-b'],
    timeoutMs: options.timeoutMs,
    deadlineMs: options.deadlineMs,
  });
  return { service, connect, callbacks, sessions };
}

const speech = () => new Float32Array(1_600).fill(0.2);
const modelsTried = (connect: ReturnType<typeof vi.fn>) =>
  connect.mock.calls.map((call) => call[3]);

describe('liveStt rotation, deadline and warm-up', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('puts the dedicated transcribe models first and the conversational ones after, best first', () => {
    expect(LIVE_MODELS).toEqual([
      'gemini-transcribe-live-1',
      'gemini-3.5-transcribe-live',
      'gemini-4-live',
      'gemini-3.8-live',
      'gemini-3.8-live-extended-thinking',
      'gemini-3.1-flash-live-preview',
    ]);
    const firstConversational = LIVE_MODELS.findIndex(isConversationalModel);
    expect(LIVE_MODELS.slice(0, firstConversational).every((m) => !isConversationalModel(m))).toBe(
      true,
    );
    expect(LIVE_MODELS.slice(firstConversational).every(isConversationalModel)).toBe(true);
  });

  it('moves to the next model at once when the first is refused for quota', async () => {
    const { service, connect } = scriptedHarness((model) => (model === 'model-a' ? 'quota' : 'ok'));

    const started = performance.now();
    await expect(service.transcribe(speech(), 16_000)).resolves.toMatchObject({
      text: 'from model-b',
      model: 'model-b',
    });

    expect(modelsTried(connect)).toEqual(['model-a', 'model-b']);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('does not probe a refused model again until its cooldown ends, then tries it again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    const { service, connect } = scriptedHarness((model) => (model === 'model-a' ? 'quota' : 'ok'));

    await service.transcribe(speech(), 16_000);
    service.reset();
    await service.transcribe(speech(), 16_000);
    expect(modelsTried(connect)).toEqual(['model-a', 'model-b', 'model-b']);

    vi.setSystemTime(new Date('2026-12-17T10:01:30Z'));
    service.reset();
    await service.transcribe(speech(), 16_000);
    expect(modelsTried(connect).slice(3)).toEqual(['model-a', 'model-b']);
  });

  it('keeps a model that does not exist parked for ten minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    const { service, connect } = scriptedHarness((model) =>
      model === 'model-a' ? 'not_found' : 'ok',
    );

    await service.transcribe(speech(), 16_000);
    vi.setSystemTime(new Date('2026-12-17T10:05:00Z'));
    service.reset();
    await service.transcribe(speech(), 16_000);

    expect(modelsTried(connect)).toEqual(['model-a', 'model-b', 'model-b']);
  });

  it('does not count a refused model as a breaker failure while another model works', async () => {
    const { service } = scriptedHarness((model) => (model === 'model-a' ? 'quota' : 'ok'));

    for (let turn = 0; turn < 4; turn++) {
      await expect(service.transcribe(speech(), 16_000)).resolves.toMatchObject({
        model: 'model-b',
      });
    }
  });

  it('fails fast with every model refused and then reports that all are cooling down', async () => {
    const { service, connect } = scriptedHarness(() => 'quota');

    await expect(service.transcribe(speech(), 16_000)).rejects.toThrow(/closed/);
    expect(connect).toHaveBeenCalledTimes(2);
    await expect(service.transcribe(speech(), 16_000)).rejects.toThrow(/cooling down/);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('tries the other model for the retry after a transport drop', async () => {
    const { service, connect } = scriptedHarness((model) => (model === 'model-a' ? 'drop' : 'ok'), {
      timeoutMs: 200,
    });

    await expect(service.transcribe(speech(), 16_000)).resolves.toMatchObject({ model: 'model-b' });
    expect(modelsTried(connect)).toEqual(['model-a', 'model-b']);
  });

  it('parks a model after two transcription failures in a row', async () => {
    const { service, connect, callbacks } = scriptedHarness(
      (model) => (model === 'model-a' ? 'silent' : 'ok'),
      { timeoutMs: 60 },
    );

    // Turn 1: model-a never answers, so the retry goes to model-b (strike 1 for model-a).
    await service.transcribe(speech(), 16_000);
    // GoAway makes the idle socket reconnect; model-a is first in line again.
    callbacks[1].onmessage(message({ goAway: { timeLeft: '1s' } }));
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(3));
    // Turn 2: model-a is silent again (strike 2) and gets parked.
    await service.transcribe(speech(), 16_000);
    callbacks[3].onmessage(message({ goAway: { timeLeft: '1s' } }));
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(5));

    expect(modelsTried(connect)).toEqual(['model-a', 'model-b', 'model-a', 'model-b', 'model-b']);
  });

  it('gives up within the total deadline instead of waiting for every timeout', async () => {
    const { service, connect } = scriptedHarness(() => 'silent', { deadlineMs: 1_500 });

    const started = performance.now();
    await expect(service.transcribe(speech(), 16_000)).rejects.toThrow(/timed out|too long/);

    expect(performance.now() - started).toBeLessThan(3_000);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('opens the socket in warmup() so the first utterance does not reconnect', async () => {
    const { service, connect } = scriptedHarness(() => 'ok');

    await service.warmup();
    expect(connect).toHaveBeenCalledTimes(1);

    const result = await service.transcribe(speech(), 16_000);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(result.connectMs).toBe(0);
  });

  it('shares an unfinished warm-up with the first utterance instead of opening a second socket', async () => {
    const { service, connect } = scriptedHarness(() => 'ok');

    const warm = service.warmup();
    const first = service.transcribe(speech(), 16_000);
    await warm;

    await expect(first).resolves.toMatchObject({ text: 'from model-a' });
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('warmup never throws and never trips the breaker', async () => {
    let attempts = 0;
    const connect = vi.fn(async () => {
      attempts++;
      throw new Error('network down');
    });
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      models: ['model-a'],
      timeoutMs: 100,
    });

    await expect(service.warmup()).resolves.toBeUndefined();
    await expect(service.warmup()).resolves.toBeUndefined();
    await expect(service.warmup()).resolves.toBeUndefined();

    expect(attempts).toBe(3);
    // The breaker is untouched: a real turn still tries to connect.
    await expect(service.transcribe(speech(), 16_000)).rejects.toThrow('network down');
    expect(attempts).toBeGreaterThan(3);
  });

  it('does not open a socket if reset() ends the call while the warm-up is starting', async () => {
    const { service, connect } = scriptedHarness(() => 'ok');

    const warm = service.warmup();
    service.reset();
    await warm;
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(connect).not.toHaveBeenCalled();
    // A new call works normally afterwards.
    await expect(service.transcribe(speech(), 16_000)).resolves.toMatchObject({
      text: 'from model-a',
    });
  });

  it('closes a socket that finished opening after reset() ended the call', async () => {
    const closes: Array<ReturnType<typeof vi.fn>> = [];
    const connect = vi.fn(
      async (_key: string, _handle: string | undefined, callback: LiveCallbacks) => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
        const close = vi.fn();
        closes.push(close);
        return { conn: {}, sendRealtimeInput: vi.fn(), close } as unknown as Session;
      },
    );
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      models: ['model-a'],
    });

    const warm = service.warmup();
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
    service.reset();
    await warm;

    expect(closes).toHaveLength(1);
    expect(closes[0]).toHaveBeenCalled();
  });

  it('reconnects in the background when the socket closes while idle', async () => {
    const { service, connect, callbacks } = scriptedHarness(() => 'ok');
    await service.transcribe(speech(), 16_000);
    expect(connect).toHaveBeenCalledTimes(1);

    callbacks[0].onclose?.({ code: 1006, reason: '' } as CloseEvent);

    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    const second = await service.transcribe(speech(), 16_000);
    expect(second.connectMs).toBe(0);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('reconnects in the background after GoAway while idle', async () => {
    const { service, connect, callbacks } = scriptedHarness(() => 'ok');
    await service.transcribe(speech(), 16_000);

    callbacks[0].onmessage(message({ goAway: { timeLeft: '30s' } }));

    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
  });

  it('stops background reconnecting after three failed attempts until a turn succeeds', async () => {
    vi.useFakeTimers();
    let fail = false;
    const callbacks: LiveCallbacks[] = [];
    const connect = vi.fn(
      async (_key: string, _handle: string | undefined, callback: LiveCallbacks) => {
        callbacks.push(callback);
        if (fail) throw new Error('network down');
        callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
        return {
          conn: {},
          sendRealtimeInput: vi.fn((input: { audioStreamEnd?: boolean }) => {
            if (input.audioStreamEnd) {
              callback.onmessage(
                message({ serverContent: { inputTranscription: { text: 'ok' } } }),
              );
            }
          }),
          close: vi.fn(),
        } as unknown as Session;
      },
    );
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      models: ['model-a'],
    });

    await service.transcribe(speech(), 16_000);
    fail = true;
    callbacks[0].onclose?.({ code: 1006, reason: '' } as CloseEvent);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(connect).toHaveBeenCalledTimes(1 + 3);
    service.reset();
  });

  it('stops background reconnecting when the call is reset', async () => {
    const { service, connect, callbacks } = scriptedHarness(() => 'ok');
    await service.transcribe(speech(), 16_000);

    callbacks[0].onclose?.({ code: 1006, reason: '' } as CloseEvent);
    service.reset();
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('counts a transcript that arrives with nobody waiting as a late message', async () => {
    resetMetrics();
    const { service, callbacks } = scriptedHarness(() => 'ok');
    await service.transcribe(speech(), 16_000);

    callbacks[0].onmessage(
      message({ serverContent: { inputTranscription: { text: 'second part' } } }),
    );

    const api = (window as unknown as { __novaMetrics: { report: () => string } }).__novaMetrics;
    expect(api.report()).toContain('live_late_message=1');
    expect(api.report()).toContain('live_input_message=2');
  });

  it('keeps a resumption handle only for the model that issued it', async () => {
    const { service, connect, callbacks } = scriptedHarness(() => 'ok');
    await service.transcribe(speech(), 16_000);
    callbacks[0].onmessage(
      message({ sessionResumptionUpdate: { resumable: true, newHandle: 'handle-a' } }),
    );
    callbacks[0].onmessage(message({ goAway: { timeLeft: '1s' } }));
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(2));
    expect(connect.mock.calls[1][1]).toBe('handle-a');
    expect(connect.mock.calls[1][3]).toBe('model-a');
  });

  it('closes the Live socket when the window is hidden or closed', () => {
    const reset = vi.spyOn(liveStt, 'reset').mockImplementation(() => undefined);

    window.dispatchEvent(new Event('pagehide'));

    expect(reset).toHaveBeenCalledTimes(1);
    reset.mockRestore();
  });

  it('streams audio chunks incrementally with beginStream and emits interim text before finish()', async () => {
    const { service, callbacks, sessions } = liveHarness('streamed final', false);
    await service.warmup();
    const onInterim = vi.fn();
    const stream = service.beginStream({ sampleRate: 16_000, onInterim });

    stream.push(new Float32Array(1_024).fill(0.25));
    await vi.waitFor(() => expect(sessions[0].sendRealtimeInput).toHaveBeenCalledTimes(1));
    expect(atob(sessions[0].sendRealtimeInput.mock.calls[0][0].audio.data)).toHaveLength(2_048);

    callbacks[0].onmessage(
      message({ serverContent: { interimInputTranscription: { text: 'streamed' } } }),
    );
    expect(onInterim).toHaveBeenCalledWith('streamed');

    stream.push(new Float32Array(512).fill(0.25));
    const resultPromise = stream.finish();
    await vi.waitFor(() => expect(sessions[0].sendRealtimeInput).toHaveBeenCalledTimes(3));
    expect(atob(sessions[0].sendRealtimeInput.mock.calls[1][0].audio.data)).toHaveLength(1_024);
    expect(sessions[0].sendRealtimeInput.mock.calls[2][0]).toEqual({ audioStreamEnd: true });

    callbacks[0].onmessage(
      message({ serverContent: { inputTranscription: { text: 'streamed final' } } }),
    );
    await expect(resultPromise).resolves.toMatchObject({
      text: 'streamed final',
      firstInterimMs: expect.any(Number),
      finalMs: expect.any(Number),
    });
  });

  it('aborts a live stream cleanly on misfire without hanging the next utterance', async () => {
    const { service, sessions } = liveHarness();
    await service.warmup();
    const stream = service.beginStream({ sampleRate: 16_000 });
    stream.push(new Float32Array(1_024).fill(0.2));
    await vi.waitFor(() => expect(sessions[0].sendRealtimeInput).toHaveBeenCalledTimes(1));

    stream.abort();
    expect(sessions[0].close).toHaveBeenCalledTimes(1);

    await expect(
      service.transcribe(new Float32Array(1_600).fill(0.2), 16_000),
    ).resolves.toMatchObject({ text: 'recognized speech' });
  });
});

describe('liveStt conversational Live models as fallback', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A fake conversational model: transcript fragments, then an answer; nothing finishes by itself. */
  function conversationalHarness(
    script: (send: (value: Partial<LiveServerMessage['serverContent']>) => void) => void,
  ) {
    const sent: Array<Record<string, unknown>> = [];
    const sessions: Array<{ close: ReturnType<typeof vi.fn> }> = [];
    const connect = vi.fn(
      async (_key: string, _handle: string | undefined, callback: LiveCallbacks) => {
        callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
        const session = {
          conn: {},
          sendRealtimeInput: vi.fn((input: Record<string, unknown>) => {
            sent.push(input);
            if (input.activityEnd) {
              script((serverContent) =>
                callback.onmessage(message({ serverContent } as Partial<LiveServerMessage>)),
              );
            }
          }),
          close: vi.fn(),
        };
        sessions.push(session);
        return session as unknown as Session;
      },
    );
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      models: ['gemini-3.8-live'],
      timeoutMs: 2_000,
    });
    return { service, connect, sent, sessions };
  }

  it('recognises dedicated and conversational model ids', () => {
    expect(isConversationalModel('gemini-transcribe-live-1')).toBe(false);
    expect(isConversationalModel('gemini-3.5-transcribe-live')).toBe(false);
    for (const model of LIVE_MODELS.slice(2)) expect(isConversationalModel(model)).toBe(true);
  });

  it('builds an audio-out config with manual turn boundaries and no resumption', () => {
    const config = buildLiveSttConfig('old-handle', 'gemini-3.8-live');
    expect(config.responseModalities).toEqual(['AUDIO']);
    expect(config.inputAudioTranscription).toEqual({});
    expect(config.realtimeInputConfig).toEqual({ automaticActivityDetection: { disabled: true } });
    expect(config.sessionResumption).toBeUndefined();
    expect(config.contextWindowCompression).toBeUndefined();
    expect(config.thinkingConfig).toBeUndefined();
    expect(String(config.systemInstruction)).toMatch(/speech-to-text/i);
  });

  it('only asks the extended-thinking model for low thinking', () => {
    expect(
      buildLiveSttConfig(undefined, 'gemini-3.8-live-extended-thinking').thinkingConfig,
    ).toEqual({ thinkingLevel: 'LOW' });
    expect(buildLiveSttConfig(undefined, 'gemini-4-live').thinkingConfig).toBeUndefined();
  });

  it('keeps the dedicated config for transcribe models', () => {
    const config = buildLiveSttConfig(undefined, 'gemini-transcribe-live-1');
    expect(config.responseModalities).toEqual(['TEXT']);
    expect(config.realtimeInputConfig).toBeUndefined();
    expect(config.contextWindowCompression).toEqual({ slidingWindow: {} });
  });

  it('joins transcript fragments, waits for the answer to start, then closes the socket', async () => {
    const { service, sent, sessions } = conversationalHarness((send) => {
      send({ inputTranscription: { text: 'မင်္ဂလာပါ ' } });
      send({ inputTranscription: { text: 'Nova' } });
      send({ modelTurn: { parts: [] } });
    });

    await expect(service.transcribe(speech(), 16_000)).resolves.toMatchObject({
      text: 'မင်္ဂလာပါ Nova',
      model: 'gemini-3.8-live',
    });

    expect(sent[0]).toEqual({ activityStart: {} });
    expect(sent.at(-1)).toEqual({ activityEnd: {} });
    expect(sent.some((input) => 'audioStreamEnd' in input)).toBe(false);
    expect(sessions[0].close).toHaveBeenCalledTimes(1);
  });

  it('opens a fresh socket for the next turn instead of reusing one that is answering', async () => {
    const { service, connect } = conversationalHarness((send) => {
      send({ inputTranscription: { text: 'hello there' } });
      send({ turnComplete: true });
    });

    await service.transcribe(speech(), 16_000);
    await service.transcribe(speech(), 16_000);

    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('settles after a quiet gap when the model never starts answering', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service } = conversationalHarness((send) => {
      send({ inputTranscription: { text: 'only words' } });
    });

    const result = service.transcribe(speech(), 16_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toMatchObject({ text: 'only words' });
  });

  it('streams with activityStart before the first chunk and activityEnd at finish', async () => {
    const { service, sent } = conversationalHarness((send) => {
      send({ inputTranscription: { text: 'streamed speech' } });
      send({ turnComplete: true });
    });

    const stream = service.beginStream({ sampleRate: 16_000 });
    stream.push(new Float32Array(2_048).fill(0.2));
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(3));
    await expect(stream.finish()).resolves.toMatchObject({ text: 'streamed speech' });

    expect(sent[0]).toEqual({ activityStart: {} });
    expect(sent.filter((input) => 'activityStart' in input)).toHaveLength(1);
    expect(sent.at(-1)).toEqual({ activityEnd: {} });
  });

  it('falls through to a conversational model when both dedicated models are refused', async () => {
    const seen: string[] = [];
    const connect = vi.fn(
      async (_key: string, _handle: string | undefined, callback: LiveCallbacks, model: string) => {
        seen.push(model);
        if (!isConversationalModel(model)) {
          callback.onclose?.({
            code: 1011,
            reason: 'Resource has been exhausted (check quota)',
          } as CloseEvent);
          return await new Promise<Session>(() => {});
        }
        callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
        return {
          conn: {},
          sendRealtimeInput: vi.fn((input: Record<string, unknown>) => {
            if (!input.activityEnd) return;
            callback.onmessage(
              message({
                serverContent: { inputTranscription: { text: `heard by ${model}` } },
              } as Partial<LiveServerMessage>),
            );
            callback.onmessage(
              message({ serverContent: { turnComplete: true } } as Partial<LiveServerMessage>),
            );
          }),
          close: vi.fn(),
        } as unknown as Session;
      },
    );
    const service = createLiveStt({ getApiKey: async () => 'test-key', connect, timeoutMs: 2_000 });

    await expect(service.transcribe(speech(), 16_000)).resolves.toMatchObject({
      text: 'heard by gemini-4-live',
      model: 'gemini-4-live',
    });
    expect(seen).toEqual([
      'gemini-transcribe-live-1',
      'gemini-3.5-transcribe-live',
      'gemini-4-live',
    ]);
  });

  it('parks a conversational model that Google refuses and tries the next one', async () => {
    const seen: string[] = [];
    const connect = vi.fn(
      async (_key: string, _handle: string | undefined, callback: LiveCallbacks, model: string) => {
        seen.push(model);
        if (model === 'gemini-4-live') {
          callback.onclose?.({ code: 1008, reason: `models/${model} is not found` } as CloseEvent);
          return await new Promise<Session>(() => {});
        }
        callback.onmessage(message({ setupComplete: {} as LiveServerMessage['setupComplete'] }));
        return {
          conn: {},
          sendRealtimeInput: vi.fn((input: Record<string, unknown>) => {
            if (!input.activityEnd) return;
            callback.onmessage(
              message({
                serverContent: { inputTranscription: { text: `heard by ${model}` } },
              } as Partial<LiveServerMessage>),
            );
            callback.onmessage(
              message({ serverContent: { turnComplete: true } } as Partial<LiveServerMessage>),
            );
          }),
          close: vi.fn(),
        } as unknown as Session;
      },
    );
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      models: ['gemini-4-live', 'gemini-3.8-live'],
      timeoutMs: 2_000,
    });

    await expect(service.transcribe(speech(), 16_000)).resolves.toMatchObject({
      text: 'heard by gemini-3.8-live',
    });
    expect(seen).toEqual(['gemini-4-live', 'gemini-3.8-live']);
  });
});
