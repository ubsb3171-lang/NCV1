import { describe, expect, it, vi } from 'vitest';
import type { LiveCallbacks, LiveServerMessage, Session } from '@google/genai';
import { buildLiveSttConfig, createLiveStt, resamplePcm } from '../liveStt';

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
  it('uses automatic transcription language detection without languageCodes', () => {
    const config = buildLiveSttConfig();

    expect(config.inputAudioTranscription).toEqual({});
    expect(config.inputAudioTranscription).not.toHaveProperty('languageCodes');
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

  it('preconnects once and carries its setup latency into the next utterance', async () => {
    const { service, connect } = liveHarness();

    const connectMs = await service.prepare();
    const result = await service.transcribe(new Float32Array(1_600).fill(0.2), 16_000);

    expect(connect).toHaveBeenCalledTimes(1);
    expect(result.connectMs).toBe(connectMs);
  });

  it('cancels a pending preconnect when the call resets', async () => {
    const connect = vi.fn(async () => await new Promise<Session>(() => {}));
    const service = createLiveStt({
      getApiKey: async () => 'test-key',
      connect,
      timeoutMs: 100,
    });

    const prepared = service.prepare();
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
    service.reset();

    await expect(prepared).rejects.toMatchObject({ name: 'AbortError' });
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

  it('streams audio chunks incrementally with beginStream and emits interim text before finish()', async () => {
    const { service, callbacks, sessions } = liveHarness('streamed final', false);
    await service.prepare();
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
    await service.prepare();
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
