import {
  devRecorderSettings,
  setDevRecorderEnabled,
  setDevRecorderLanguage,
  setDevRecorderTag,
  type DevRecorderLanguage,
  type DevRecorderTag,
} from '../stores/devRecorderSettings.svelte';

export {
  DEV_RECORDER_LANGUAGE_STORAGE_KEY,
  DEV_RECORDER_STORAGE_KEY,
  DEV_RECORDER_TAG_STORAGE_KEY,
} from '../stores/devRecorderSettings.svelte';
export type { DevRecorderLanguage, DevRecorderTag } from '../stores/devRecorderSettings.svelte';

export type DevRecorderRoute =
  | 'processed'
  | 'dropped_not_listening'
  | 'smart_barge'
  | 'echo_suppressed'
  | 'too_short'
  | 'non_speech_marker'
  | 'other';

export interface DevRecorderUtteranceMetadata {
  utteranceId?: string;
  timestamp: string;
  durationMs: number;
  levels: Record<string, unknown>;
  effectiveFloorDb: number | null;
  noiseDb: number | null;
  phaseAtUtterance: string;
  route: DevRecorderRoute;
  dropReason?: string;
  ttsSpeakingAtStart: boolean;
  tag: DevRecorderTag;
  language: DevRecorderLanguage;
  ttsOverlap: boolean;
  peakDb: number | null;
  rmsDb: number | null;
  voicedMs: number | null;
  sttText: string | null;
  sttEmpty: boolean;
  agcEnabled: boolean;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  micDeviceId: string;
  kind: 'utterance';
  speakerLabel?: 'Owner' | 'Other' | 'Unknown' | null;
  speakerId?: string | null;
  ownerSimilarity?: number | null;
  bestOtherSimilarity?: number | null;
  unknownReason?: string | null;
  speakerLatencyMs?: number | null;
  speakerReliable?: boolean;
}

type Invoke = (
  command: string,
  bytes?: Uint8Array,
  options?: { headers?: Record<string, string> },
) => Promise<unknown>;

type RecorderEventFields = Record<string, string | number | boolean | null>;

const EVENT_FLUSH_INTERVAL_MS = 5_000;
const MAX_EVENT_BUFFER = 50_000;

export function devToolsAvailable(): boolean {
  return import.meta.env.DEV || import.meta.env.VITE_NOVA_DEV_TOOLS === '1';
}

export function isTauriContext(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export class DevRecorder {
  notice = '';
  private timeline: Array<Record<string, unknown>> = [];
  private timelineBucket: Array<{
    rmsDb: number;
    noiseDb: number;
    effectiveFloorDb: number;
    gateOpen: boolean;
  }> = [];
  private timelineSecond = 0;
  private consecutiveWavFailures = 0;
  private callStem: string | null = null;
  private callStartedAt = 0;
  private events: Array<Record<string, unknown>> = [];
  private eventTimer: ReturnType<typeof setInterval> | null = null;
  private eventFlush: Promise<void> | null = null;

  constructor(
    private readonly invoke: Invoke,
    private readonly available = devToolsAvailable() && isTauriContext(),
  ) {}

  get enabled(): boolean {
    return devRecorderSettings.enabled;
  }

  get tag(): DevRecorderTag {
    return devRecorderSettings.tag;
  }

  get language(): DevRecorderLanguage {
    return devRecorderSettings.language;
  }

  setEnabled(enabled: boolean): void {
    if (!setDevRecorderEnabled(enabled)) this.notice = 'Unable to save recorder setting';
    if (!enabled) {
      this.resetCallState();
    }
  }

  setTag(tag: DevRecorderTag): void {
    if (!setDevRecorderTag(tag)) this.notice = 'Unable to save recorder tag';
  }

  setLanguage(language: DevRecorderLanguage): void {
    if (!setDevRecorderLanguage(language)) this.notice = 'Unable to save recorder language';
  }

  recordTimelineSample(
    rmsDb: number,
    noiseDb: number,
    effectiveFloorDb: number,
    gateOpen: boolean,
    now = Date.now(),
  ): void {
    if (!this.enabled) return;
    const second = Math.floor(now / 1000);
    if (this.timelineSecond === 0) this.timelineSecond = second;
    if (second !== this.timelineSecond) {
      this.flushTimelineSecond();
      this.timelineSecond = second;
    }
    this.timelineBucket.push({ rmsDb, noiseDb, effectiveFloorDb, gateOpen });
  }

  private flushTimelineSecond(): void {
    if (this.timelineBucket.length === 0) return;
    const median = (values: readonly number[]): number => {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const rmsDb = median(this.timelineBucket.map((frame) => frame.rmsDb));
    const noiseDb = median(this.timelineBucket.map((frame) => frame.noiseDb));
    const effectiveFloorDb = median(this.timelineBucket.map((frame) => frame.effectiveFloorDb));
    const gateOpenFraction =
      this.timelineBucket.filter((frame) => frame.gateOpen).length / this.timelineBucket.length;
    this.timeline.push({ rmsDb, noiseDb, effectiveFloorDb, gateOpenFraction });
    if (this.timeline.length > 14_400) this.timeline.shift();
    this.timelineBucket = [];
  }

  async saveUtterance(
    pcm: Float32Array,
    metadata: Omit<DevRecorderUtteranceMetadata, 'tag' | 'language' | 'kind'>,
  ): Promise<unknown | null> {
    if (!this.enabled || !this.available) return null;
    const full: DevRecorderUtteranceMetadata = {
      ...metadata,
      tag: this.tag,
      language: this.language,
      kind: 'utterance',
    };
    try {
      const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      const result = await this.invoke('dev_rec_save', bytes, {
        headers: {
          'x-sample-rate': '16000',
          'x-dev-rec-metadata': encodeURIComponent(JSON.stringify(full)),
        },
      });
      this.consecutiveWavFailures = 0;
      this.notice = '';
      return result;
    } catch (error) {
      this.consecutiveWavFailures += 1;
      const reason = error instanceof Error ? error.message : String(error);
      if (this.consecutiveWavFailures >= 3) {
        this.notice = `Recording stopped after repeated WAV write failures: ${reason}`;
        this.setEnabled(false);
        console.warn('dev recorder disabled after repeated WAV IPC failures', error);
      } else {
        this.notice = `Recording failed (${this.consecutiveWavFailures}/3): ${reason}`;
        console.warn('dev recorder WAV IPC failure', error);
      }
      return null;
    }
  }

  beginCall(): boolean {
    if (!this.enabled || !this.available) return false;
    this.resetCallState();
    this.callStem = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.callStartedAt = performance.now();
    this.recordEvent('call.start', {});
    this.eventTimer = setInterval(() => void this.flushEvents(), EVENT_FLUSH_INTERVAL_MS);
    return true;
  }

  recordEvent(name: string, fields: RecorderEventFields = {}): void {
    if (!this.enabled || !this.available || !this.callStem) return;
    this.events.push({
      t: Math.max(0, Math.round(performance.now() - this.callStartedAt)),
      name,
      ...fields,
    });
    if (this.events.length > MAX_EVENT_BUFFER) this.events.shift();
  }

  async endCall(counters: Record<string, unknown>): Promise<unknown | null> {
    if (this.eventTimer !== null) {
      clearInterval(this.eventTimer);
      this.eventTimer = null;
    }
    if (!this.enabled || !this.available) {
      this.resetCallState();
      return null;
    }
    this.flushTimelineSecond();
    const stem =
      this.callStem ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      if (this.eventFlush) await this.eventFlush;
      await this.flushEvents();
      const body = new TextEncoder().encode(
        JSON.stringify({
          kind: 'call',
          timestamp: new Date().toISOString(),
          timeline: this.timeline,
          counters,
        }),
      );
      return await this.invoke('dev_rec_save', body, {
        headers: {
          'x-sample-rate': '16000',
          'x-dev-rec-kind': 'call',
          'x-dev-rec-stem': stem,
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.notice = `Call timeline could not be saved: ${reason}`;
      console.warn('dev recorder call timeline IPC failure', error);
      return null;
    } finally {
      this.resetCallState();
    }
  }

  private async flushEvents(): Promise<void> {
    if (!this.enabled || !this.available || !this.callStem || this.events.length === 0) return;
    if (this.eventFlush) return this.eventFlush;
    const batch = this.events.splice(0);
    const stem = this.callStem;
    const body = new TextEncoder().encode(
      `${batch.map((event) => JSON.stringify(event)).join('\n')}\n`,
    );
    this.eventFlush = this.invoke('dev_rec_save', body, {
      headers: {
        'x-dev-rec-kind': 'events',
        'x-dev-rec-stem': stem,
      },
    })
      .then(() => {
        this.notice = '';
      })
      .catch((error: unknown) => {
        this.events = [...batch, ...this.events].slice(-MAX_EVENT_BUFFER);
        const reason = error instanceof Error ? error.message : String(error);
        this.notice = `Flight-recorder events could not be saved: ${reason}`;
        console.warn('dev recorder event IPC failure', error);
      })
      .finally(() => {
        this.eventFlush = null;
      });
    return this.eventFlush;
  }

  private resetCallState(): void {
    if (this.eventTimer !== null) {
      clearInterval(this.eventTimer);
      this.eventTimer = null;
    }
    this.timeline = [];
    this.timelineBucket = [];
    this.timelineSecond = 0;
    this.events = [];
    this.callStem = null;
    this.callStartedAt = 0;
  }

  async stats(): Promise<unknown> {
    return this.invoke('dev_rec_stats');
  }

  async openDir(): Promise<void> {
    await this.invoke('dev_rec_open_dir');
  }

  async deleteAll(): Promise<void> {
    await this.invoke('dev_rec_delete_all');
  }
}
