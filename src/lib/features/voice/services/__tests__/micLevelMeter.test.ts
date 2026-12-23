import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MicLevelMeter } from '../micLevelMeter';

let workletNode: FakeWorkletNode;
let trackStop: ReturnType<typeof vi.fn>;
let contextClose: ReturnType<typeof vi.fn>;

function registerWorkletNode(node: FakeWorkletNode): void {
  workletNode = node;
}

class FakeNode {
  connect = vi.fn();
  disconnect = vi.fn();
  gain = { value: 1 };
}

class FakeWorkletNode extends FakeNode {
  port = { onmessage: null as ((event: MessageEvent<Float32Array>) => void) | null };
  constructor() {
    super();
    registerWorkletNode(this);
  }
}

class FakeAudioContext {
  static closeMock = vi.fn().mockResolvedValue(undefined);
  state = 'running';
  destination = {};
  audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
  resume = vi.fn().mockResolvedValue(undefined);
  close = FakeAudioContext.closeMock;
  createMediaStreamSource = vi.fn(() => new FakeNode());
  createGain = vi.fn(() => new FakeNode());
}

describe('MicLevelMeter', () => {
  beforeEach(() => {
    trackStop = vi.fn();
    FakeAudioContext.closeMock = vi.fn().mockResolvedValue(undefined);
    contextClose = FakeAudioContext.closeMock;
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getAudioTracks: () => [{ getSettings: () => ({ autoGainControl: false }) }],
          getTracks: () => [{ stop: trackStop }],
        }),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the call microphone constraints and emits the same four-frame window level', async () => {
    const getUserMedia = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>;
    const readings: number[] = [];
    const meter = new MicLevelMeter({ deviceId: 'mic-x', autoGainControl: false });
    await meter.start((reading) => readings.push(reading.windowDb));

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
        sampleRate: 16_000,
        deviceId: { exact: 'mic-x' },
      },
    });
    expect(meter.actualAutoGainControl).toBe(false);

    workletNode.port.onmessage?.({
      data: new Float32Array(512).fill(0.5),
    } as MessageEvent<Float32Array>);
    expect(readings[0]).toBeCloseTo(10 * Math.log10(0.25));

    await meter.stop();
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(contextClose).toHaveBeenCalledTimes(1);
  });
});
