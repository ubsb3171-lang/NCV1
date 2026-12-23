import {
  CaptureGate,
  computeFloorFromCalibration,
  framePower,
  type CaptureCalibrationResult,
} from './captureGate';

export type MicMeterPhase = 'live' | 'ambient' | 'speech';

export interface MicMeterReading {
  windowDb: number;
  phase: MicMeterPhase;
  elapsedMs?: number;
}

export interface MicLevelMeterOptions {
  deviceId?: string;
  autoGainControl: boolean;
}

export interface CalibrationProgress extends MicMeterReading {
  phase: 'ambient' | 'speech';
}

export class MicLevelMeter {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private silentGain: GainNode | null = null;
  private onReading: ((reading: MicMeterReading) => void) | null = null;
  private actualAgcEnabled: boolean | null = null;
  private gate = new CaptureGate();

  constructor(private readonly options: MicLevelMeterOptions) {}

  get actualAutoGainControl(): boolean | null {
    return this.actualAgcEnabled;
  }

  async start(onReading: (reading: MicMeterReading) => void): Promise<void> {
    if (this.context) await this.stop();
    this.onReading = onReading;
    this.gate.reset();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access is not available in this environment.');
    }

    try {
      const audio: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: this.options.autoGainControl,
        sampleRate: 16_000,
      };
      if (this.options.deviceId) audio.deviceId = { exact: this.options.deviceId };
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
      const track = this.stream.getAudioTracks()[0];
      const actualAgc = track?.getSettings().autoGainControl;
      this.actualAgcEnabled = typeof actualAgc === 'boolean' ? actualAgc : null;

      const context = new AudioContext({ sampleRate: 16_000 });
      this.context = context;
      if (context.state === 'suspended') await context.resume();
      if (!context.audioWorklet || typeof AudioWorkletNode === 'undefined') {
        throw new Error('AudioWorklet is unavailable; microphone metering cannot start.');
      }
      await context.audioWorklet.addModule('/worklets/capture.js');
      this.source = context.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(context, 'nova-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      this.silentGain = context.createGain();
      this.silentGain.gain.value = 0;
      this.node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const { windowDb } = this.gate.update(framePower(event.data), null);
        this.onReading?.({ windowDb, phase: 'live' });
      };
      this.source.connect(this.node);
      this.node.connect(this.silentGain);
      this.silentGain.connect(context.destination);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  async calibrate(
    onProgress: (progress: CalibrationProgress) => void,
  ): Promise<CaptureCalibrationResult> {
    const ambientWindowsDb: number[] = [];
    const speechWindowsDb: number[] = [];
    let startAt = 0;
    await this.start(({ windowDb }) => {
      const elapsedMs = performance.now() - startAt;
      if (elapsedMs < 2_000) {
        ambientWindowsDb.push(windowDb);
        onProgress({ windowDb, elapsedMs, phase: 'ambient' });
      } else if (elapsedMs < 7_000) {
        speechWindowsDb.push(windowDb);
        onProgress({ windowDb, elapsedMs, phase: 'speech' });
      }
    });
    startAt = performance.now();

    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 2_000));
      await new Promise<void>((resolve) => setTimeout(resolve, 5_000));
    } finally {
      await this.stop();
    }

    return computeFloorFromCalibration(ambientWindowsDb, speechWindowsDb);
  }

  async stop(): Promise<void> {
    this.onReading = null;
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node = null;
    }
    this.source?.disconnect();
    this.source = null;
    this.silentGain?.disconnect();
    this.silentGain = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    const context = this.context;
    this.context = null;
    if (context && context.state !== 'closed') {
      await context.close().catch((error: unknown) => {
        console.error('Failed to close microphone meter audio context', error);
      });
    }
  }
}
