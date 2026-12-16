import { describe, expect, it, vi } from 'vitest';
import type { LiveCallbacks, LiveServerMessage, Session } from '@google/genai';
import { createLiveStt, resamplePcm } from '../liveStt';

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
    expect(resamplePcm(new Float32Array([0, 1]), 8_000)).toEqual(
      new Float32Array([0, 0.5, 1, 1]),
    );
  });
});
