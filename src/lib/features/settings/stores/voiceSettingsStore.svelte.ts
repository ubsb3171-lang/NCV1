export type SttMode = 'live' | 'cloud' | 'local';

export const VOICE_SETTINGS_STORAGE_KEY = 'nova-voice-settings';
const DEFAULT_STT_MODE: SttMode = 'live';
export const DEFAULT_CAPTURE_FLOOR_DB = -50;

export interface MicrophoneSettings {
  deviceId: string;
  autoGainControl: boolean;
  captureFloorEnabled: boolean;
  captureFloorDb: number;
  captureFloorAuto: boolean;
  calibratedDb: number | null;
}

function isSttMode(value: unknown): value is SttMode {
  return value === 'live' || value === 'cloud' || value === 'local';
}

function readStoredSttMode(): SttMode {
  try {
    const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_STT_MODE;
    const parsed: unknown = JSON.parse(raw);
    const mode = (parsed as { sttMode?: unknown } | null)?.sttMode;
    return isSttMode(mode) ? mode : DEFAULT_STT_MODE;
  } catch {
    return DEFAULT_STT_MODE;
  }
}

function readStoredMicrophoneSettings(): MicrophoneSettings {
  const fallback: MicrophoneSettings = {
    deviceId: '',
    autoGainControl: true,
    captureFloorEnabled: false,
    captureFloorDb: DEFAULT_CAPTURE_FLOOR_DB,
    captureFloorAuto: true,
    calibratedDb: null,
  };
  try {
    const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<MicrophoneSettings> | null;
    const threshold =
      typeof parsed?.captureFloorDb === 'number' && Number.isFinite(parsed.captureFloorDb)
        ? Math.min(0, Math.max(-120, parsed.captureFloorDb))
        : fallback.captureFloorDb;
    return {
      deviceId: typeof parsed?.deviceId === 'string' ? parsed.deviceId : '',
      autoGainControl:
        typeof parsed?.autoGainControl === 'boolean'
          ? parsed.autoGainControl
          : fallback.autoGainControl,
      captureFloorEnabled:
        typeof parsed?.captureFloorEnabled === 'boolean'
          ? parsed.captureFloorEnabled
          : fallback.captureFloorEnabled,
      captureFloorDb: threshold,
      captureFloorAuto:
        typeof parsed?.captureFloorAuto === 'boolean'
          ? parsed.captureFloorAuto
          : fallback.captureFloorAuto,
      calibratedDb:
        typeof parsed?.calibratedDb === 'number' && Number.isFinite(parsed.calibratedDb)
          ? parsed.calibratedDb
          : null,
    };
  } catch {
    return fallback;
  }
}

/**
 * Phone-call preferences chosen in Settings → Phone.
 * Only a per-user preference is stored here (never a secret); storage failures fall back to defaults.
 */
export class VoiceSettingsStore {
  sttMode = $state<SttMode>(readStoredSttMode());
  private microphone = $state<MicrophoneSettings>(readStoredMicrophoneSettings());

  get microphoneDeviceId() {
    return this.microphone.deviceId;
  }

  get autoGainControl() {
    return this.microphone.autoGainControl;
  }

  get captureFloorDb() {
    return this.microphone.captureFloorDb;
  }

  get captureFloorEnabled() {
    return this.microphone.captureFloorEnabled;
  }

  get captureFloorAuto() {
    return this.microphone.captureFloorAuto;
  }

  get calibratedCaptureFloorDb() {
    return this.microphone.calibratedDb;
  }

  setSttMode(mode: SttMode) {
    this.sttMode = mode;
    try {
      const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      localStorage.setItem(
        VOICE_SETTINGS_STORAGE_KEY,
        JSON.stringify({ ...existing, sttMode: mode }),
      );
    } catch {
      // Storage can be unavailable (private mode, blocked data); the choice then lasts for this session only.
    }
  }

  setMicrophoneDevice(deviceId: string) {
    if (this.microphone.deviceId === deviceId) return;
    this.microphone = { ...this.microphone, deviceId, calibratedDb: null };
    this.persistMicrophone();
  }

  setAutoGainControl(enabled: boolean) {
    if (this.microphone.autoGainControl === enabled) return;
    this.microphone = { ...this.microphone, autoGainControl: enabled, calibratedDb: null };
    this.persistMicrophone();
  }

  setCaptureFloorDb(db: number) {
    if (!Number.isFinite(db)) return;
    const threshold = Math.min(0, Math.max(-120, db));
    this.microphone = {
      ...this.microphone,
      captureFloorDb: threshold,
      captureFloorAuto: false,
      calibratedDb: null,
    };
    this.persistMicrophone();
  }

  setCaptureFloorEnabled(enabled: boolean) {
    this.microphone = { ...this.microphone, captureFloorEnabled: enabled };
    this.persistMicrophone();
  }

  setCaptureFloorAuto(enabled: boolean) {
    this.microphone = {
      ...this.microphone,
      captureFloorAuto: enabled,
      calibratedDb: null,
    };
    this.persistMicrophone();
  }

  setCalibratedCaptureFloorDb(db: number | null) {
    this.microphone = { ...this.microphone, calibratedDb: db };
    this.persistMicrophone();
  }

  private persistMicrophone() {
    try {
      const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      localStorage.setItem(
        VOICE_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          ...existing,
          sttMode: this.sttMode,
          ...this.microphone,
        }),
      );
    } catch {
      // Storage can be unavailable; microphone choices last for this session only.
    }
  }
}

export const voiceSettings = new VoiceSettingsStore();
