export type DevRecorderTag = 'Owner' | 'Other person' | 'TV-media' | 'Nova speaking' | 'Unknown';
export type DevRecorderLanguage = 'Burmese' | 'English' | 'Mixed' | 'n-a';

export interface DevRecorderUtteranceMetadata {
  timestamp: string;
  durationMs: number;
  levels: Record<string, unknown>;
  effectiveFloorDb: number | null;
  noiseDb: number | null;
  tag: DevRecorderTag;
  language: DevRecorderLanguage;
  ttsOverlap: boolean;
  agcEnabled: boolean;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  micDeviceId: string;
  kind: 'utterance';
}

type Invoke = (
  command: string,
  bytes?: Uint8Array,
  options?: { headers?: Record<string, string> },
) => Promise<unknown>;

export const DEV_RECORDER_STORAGE_KEY = 'nova-dev-recorder';
export const DEV_RECORDER_TAG_STORAGE_KEY = 'nova-dev-recorder-tag';
export const DEV_RECORDER_LANGUAGE_STORAGE_KEY = 'nova-dev-recorder-language';

export function devToolsAvailable(): boolean {
  return import.meta.env.DEV || import.meta.env.VITE_NOVA_DEV_TOOLS === '1';
}

export function isTauriContext(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function readDevRecorderEnabled(): boolean {
  try {
    return localStorage.getItem(DEV_RECORDER_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readStoredTag(): DevRecorderTag {
  try {
    const value = localStorage.getItem(DEV_RECORDER_TAG_STORAGE_KEY);
    if (value === 'Owner' || value === 'Other person' || value === 'TV-media' || value === 'Nova speaking') return value;
  } catch {}
  return 'Unknown';
}

function readStoredLanguage(): DevRecorderLanguage {
  try {
    const value = localStorage.getItem(DEV_RECORDER_LANGUAGE_STORAGE_KEY);
    if (value === 'Burmese' || value === 'English' || value === 'Mixed') return value;
  } catch {}
  return 'n-a';
}

export class DevRecorder {
  enabled = readDevRecorderEnabled();
  tag: DevRecorderTag = readStoredTag();
  language: DevRecorderLanguage = readStoredLanguage();
  notice = '';
  private timeline: Array<Record<string, unknown>> = [];
  private timelineBucket: Array<{
    rmsDb: number;
    noiseDb: number;
    effectiveFloorDb: number;
    gateOpen: boolean;
  }> = [];
  private timelineSecond = 0;

  constructor(
    private readonly invoke: Invoke,
    private readonly available = devToolsAvailable() && isTauriContext(),
  ) {}

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.timeline = [];
      this.timelineBucket = [];
      this.timelineSecond = 0;
    }
    try {
      localStorage.setItem(DEV_RECORDER_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      this.notice = 'Unable to save recorder setting';
    }
  }

  setTag(tag: DevRecorderTag): void {
    this.tag = tag;
    try { localStorage.setItem(DEV_RECORDER_TAG_STORAGE_KEY, tag); } catch {}
  }

  setLanguage(language: DevRecorderLanguage): void {
    this.language = language;
    try { localStorage.setItem(DEV_RECORDER_LANGUAGE_STORAGE_KEY, language); } catch {}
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
      return sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;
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
      return await this.invoke('dev_rec_save', bytes, {
        headers: {
          'x-sample-rate': '16000',
          'x-dev-rec-metadata': encodeURIComponent(JSON.stringify(full)),
        },
      });
    } catch (error) {
      this.notice = 'Recording failed; recording stopped.';
      this.enabled = false;
      try { localStorage.setItem(DEV_RECORDER_STORAGE_KEY, 'false'); } catch {}
      console.warn('dev recorder disabled after IPC failure', error);
      return null;
    }
  }

  async endCall(counters: Record<string, unknown>): Promise<unknown | null> {
    if (!this.enabled || !this.available) return null;
    this.flushTimelineSecond();
    try {
      return await this.invoke('dev_rec_save', new Uint8Array(0), {
        headers: {
          'x-sample-rate': '16000',
          'x-dev-rec-metadata': encodeURIComponent(JSON.stringify({
            kind: 'call',
            timestamp: new Date().toISOString(),
            timeline: this.timeline,
            counters,
          })),
        },
      });
    } catch {
      this.notice = 'Call recording failed; recording stopped.';
      this.enabled = false;
      return null;
    } finally {
      this.timeline = [];
    }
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
