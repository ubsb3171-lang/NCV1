export type SttMode = 'live' | 'cloud' | 'local';

export const VOICE_SETTINGS_STORAGE_KEY = 'nova-voice-settings';
const DEFAULT_STT_MODE: SttMode = 'live';
export const DEFAULT_CAPTURE_FLOOR_DB = -50;
const CAPTURE_FLOOR_SCHEMA = 1;

export interface MicrophoneSettings {
  deviceId: string;
  autoGainControl: boolean;
  captureFloorEnabled: boolean;
  captureFloorDb: number;
  captureFloorAuto: boolean;
  calibratedDb: number | null;
  calibrationInvalidated: boolean;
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

function readStoredSpeakerIdEnabled(): boolean {
  try {
    const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { speakerIdEnabled?: unknown } | null;
    return parsed?.speakerIdEnabled === true;
  } catch {
    return false;
  }
}

function readStoredAllowCloudStt(): boolean {
  try {
    const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { allowCloudStt?: unknown } | null;
    return typeof parsed?.allowCloudStt === 'boolean' ? parsed.allowCloudStt : true;
  } catch {
    return true;
  }
}

function readStoredMicrophoneSettings(): MicrophoneSettings {
  const fallback: MicrophoneSettings = {
    deviceId: '',
    autoGainControl: true,
    captureFloorEnabled: true,
    captureFloorDb: DEFAULT_CAPTURE_FLOOR_DB,
    captureFloorAuto: true,
    calibratedDb: null,
    calibrationInvalidated: false,
  };
  try {
    const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as
      (Partial<MicrophoneSettings> & { captureFloorSchema?: unknown }) | null;
    const currentSchema = parsed?.captureFloorSchema === CAPTURE_FLOOR_SCHEMA;
    const storedEnabled =
      typeof parsed?.captureFloorEnabled === 'boolean'
        ? parsed.captureFloorEnabled
        : fallback.captureFloorEnabled;
    const captureFloorEnabled = currentSchema ? storedEnabled : true;
    const threshold =
      typeof parsed?.captureFloorDb === 'number' && Number.isFinite(parsed.captureFloorDb)
        ? Math.min(-10, Math.max(-70, parsed.captureFloorDb))
        : fallback.captureFloorDb;
    return {
      deviceId: typeof parsed?.deviceId === 'string' ? parsed.deviceId : '',
      autoGainControl:
        typeof parsed?.autoGainControl === 'boolean'
          ? parsed.autoGainControl
          : fallback.autoGainControl,
      captureFloorEnabled,
      captureFloorDb: threshold,
      captureFloorAuto:
        typeof parsed?.captureFloorAuto === 'boolean'
          ? parsed.captureFloorAuto
          : fallback.captureFloorAuto,
      calibratedDb:
        typeof parsed?.calibratedDb === 'number' && Number.isFinite(parsed.calibratedDb)
          ? parsed.calibratedDb
          : null,
      calibrationInvalidated: parsed?.calibrationInvalidated === true,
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
  allowCloudStt = $state<boolean>(readStoredAllowCloudStt());
  speakerIdEnabled = $state<boolean>(readStoredSpeakerIdEnabled());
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

  get captureFloorCalibrationInvalidated() {
    return this.microphone.calibrationInvalidated;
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

  setAllowCloudStt(enabled: boolean) {
    this.allowCloudStt = enabled;
    try {
      const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      localStorage.setItem(
        VOICE_SETTINGS_STORAGE_KEY,
        JSON.stringify({ ...existing, allowCloudStt: enabled }),
      );
    } catch {
      // Storage can be unavailable; the choice lasts for this session only.
    }
  }

  setSpeakerIdEnabled(enabled: boolean) {
    this.speakerIdEnabled = enabled;
    try {
      const raw = localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
      const existing = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      localStorage.setItem(
        VOICE_SETTINGS_STORAGE_KEY,
        JSON.stringify({ ...existing, sttMode: this.sttMode, speakerIdEnabled: enabled }),
      );
    } catch {
      // Storage can be unavailable; the choice then lasts for this session only.
    }
  }

  setMicrophoneDevice(deviceId: string) {
    if (this.microphone.deviceId === deviceId) return;
    const calibrationInvalidated =
      this.microphone.calibrationInvalidated || this.microphone.calibratedDb !== null;
    this.microphone = {
      ...this.microphone,
      deviceId,
      calibratedDb: null,
      calibrationInvalidated,
      captureFloorEnabled: calibrationInvalidated ? false : this.microphone.captureFloorEnabled,
    };
    this.persistMicrophone();
  }

  setAutoGainControl(enabled: boolean) {
    if (this.microphone.autoGainControl === enabled) return;
    const calibrationInvalidated =
      this.microphone.calibrationInvalidated || this.microphone.calibratedDb !== null;
    this.microphone = {
      ...this.microphone,
      autoGainControl: enabled,
      calibratedDb: null,
      calibrationInvalidated,
      captureFloorEnabled: calibrationInvalidated ? false : this.microphone.captureFloorEnabled,
    };
    this.persistMicrophone();
  }

  setCaptureFloorDb(db: number) {
    if (!Number.isFinite(db)) return;
    const threshold = Math.min(-10, Math.max(-70, db));
    this.microphone = {
      ...this.microphone,
      captureFloorDb: threshold,
      captureFloorAuto: false,
      calibratedDb: null,
      calibrationInvalidated: false,
    };
    this.persistMicrophone();
  }

  setCaptureFloorEnabled(enabled: boolean) {
    if (enabled && this.microphone.calibrationInvalidated) return;
    this.microphone = { ...this.microphone, captureFloorEnabled: enabled };
    this.persistMicrophone();
  }

  setCaptureFloorAuto(enabled: boolean) {
    this.microphone = {
      ...this.microphone,
      captureFloorAuto: enabled,
      calibratedDb: null,
      calibrationInvalidated: false,
    };
    this.persistMicrophone();
  }

  setCalibratedCaptureFloorDb(db: number | null) {
    if (db === null) {
      this.microphone = { ...this.microphone, calibratedDb: null };
    } else {
      const threshold = Math.min(-10, Math.max(-70, db));
      this.microphone = {
        ...this.microphone,
        captureFloorDb: threshold,
        captureFloorAuto: false,
        calibratedDb: threshold,
        calibrationInvalidated: false,
      };
    }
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
          captureFloorSchema: CAPTURE_FLOOR_SCHEMA,
          sttMode: this.sttMode,
          speakerIdEnabled: this.speakerIdEnabled,
          ...this.microphone,
        }),
      );
    } catch {
      // Storage can be unavailable; microphone choices last for this session only.
    }
  }
}

export const voiceSettings = new VoiceSettingsStore();
