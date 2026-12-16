export type SttMode = 'live' | 'cloud' | 'local';

export const VOICE_SETTINGS_STORAGE_KEY = 'nova-voice-settings';
const DEFAULT_STT_MODE: SttMode = 'live';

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

/**
 * Phone-call preferences chosen in Settings → Phone.
 * Only a per-user preference is stored here (never a secret); storage failures fall back to defaults.
 */
export class VoiceSettingsStore {
  sttMode = $state<SttMode>(readStoredSttMode());

  setSttMode(mode: SttMode) {
    this.sttMode = mode;
    try {
      localStorage.setItem(VOICE_SETTINGS_STORAGE_KEY, JSON.stringify({ sttMode: mode }));
    } catch {
      // Storage can be unavailable (private mode, blocked data); the choice then lasts for this session only.
    }
  }
}

export const voiceSettings = new VoiceSettingsStore();
