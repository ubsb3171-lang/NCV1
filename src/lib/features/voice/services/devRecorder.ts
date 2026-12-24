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

  constructor(private readonly invoke: Invoke) {}

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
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

  recordTimelineSample(rmsDb: number, noiseDb: number, effectiveFloorDb: number, gateOpen: boolean): void {
    if (!this.enabled) return;
    this.timeline.push({ rmsDb, noiseDb, effectiveFloorDb, gateOpen });
  }

  async saveUtterance(
    pcm: Float32Array,
    metadata: Omit<DevRecorderUtteranceMetadata, 'tag' | 'language' | 'kind'>,
  ): Promise<unknown | null> {
    if (!this.enabled) return null;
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
          'x-dev-rec-metadata': JSON.stringify(full),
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
    if (!this.enabled) return null;
    try {
      return await this.invoke('dev_rec_save', new Uint8Array(0), {
        headers: {
          'x-sample-rate': '16000',
          'x-dev-rec-metadata': JSON.stringify({
            kind: 'call',
            timestamp: new Date().toISOString(),
            timeline: this.timeline,
            counters,
          }),
        },
      });
    } catch (error) {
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
