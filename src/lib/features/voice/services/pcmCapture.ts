import { resamplePcm } from './liveStt';

const TARGET_SAMPLE_RATE = 16_000;

export interface PcmCaptureOptions {
  deviceId?: string;
  autoGainControl: boolean;
  onError?: (error: unknown) => void;
}

export interface PcmCaptureSession {
  readonly actualAutoGainControl: boolean | null;
  stop: () => Promise<Float32Array>;
}

export function buildCaptureConstraints(options: {
  autoGainControl: boolean;
  deviceId?: string;
}): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: options.autoGainControl,
    sampleRate: TARGET_SAMPLE_RATE,
  };
  if (options.deviceId) {
    constraints.deviceId = { exact: options.deviceId };
  }
  return constraints;
}

/**
 * Captures mono 16 kHz Float32Array PCM using the same getUserMedia constraints,
 * AudioWorklet (/worklets/capture.js) + ScriptProcessor fallback, and resamplePcm
 * path as VoiceCall, with no compressed intermediate.
 */
export async function startPcmCapture(options: PcmCaptureOptions): Promise<PcmCaptureSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access is unavailable on this device.');
  }

  const context = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  const constraints = buildCaptureConstraints(options);

  let stream: MediaStream | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  const chunks: Float32Array[] = [];
  let stopped = false;

  const cleanup = async () => {
    if (processor) {
      processor.onaudioprocess = null;
      processor.disconnect();
      processor = null;
    }
    if (workletNode) {
      workletNode.port.onmessage = null;
      workletNode.disconnect();
      workletNode = null;
    }
    source?.disconnect();
    source = null;
    silentGain?.disconnect();
    silentGain = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (context.state !== 'closed') {
      await context.close();
    }
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
    const track = stream.getAudioTracks()[0];
    const actualAgc = track?.getSettings?.().autoGainControl;
    const actualAutoGainControl = typeof actualAgc === 'boolean' ? actualAgc : null;

    if (context.state === 'suspended') {
      await context.resume();
    }

    source = context.createMediaStreamSource(stream);
    silentGain = context.createGain();
    silentGain.gain.value = 0;

    let usingWorklet = false;
    if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        await context.audioWorklet.addModule('/worklets/capture.js');
        const node = new AudioWorkletNode(context, 'nova-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        node.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (stopped) return;
          const resampled = resamplePcm(event.data, context.sampleRate);
          if (resampled.length > 0) chunks.push(resampled);
        };
        workletNode = node;
        source.connect(node);
        node.connect(silentGain);
        usingWorklet = true;
      } catch (error) {
        options.onError?.(error);
      }
    }

    if (!usingWorklet) {
      processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        if (stopped) return;
        const resampled = resamplePcm(event.inputBuffer.getChannelData(0), context.sampleRate);
        if (resampled.length > 0) chunks.push(resampled);
      };
      source.connect(processor);
      processor.connect(silentGain);
    }

    silentGain.connect(context.destination);

    return {
      actualAutoGainControl,
      async stop() {
        if (!stopped) {
          stopped = true;
          await cleanup();
        }
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const pcm = new Float32Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          pcm.set(chunk, offset);
          offset += chunk.length;
        }
        return pcm;
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
