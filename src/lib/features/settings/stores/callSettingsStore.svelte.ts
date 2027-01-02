export type VadMode = 'auto' | 'rms';
export type BargeInMode = 'classic' | 'smart';
export type EarMode = 'off' | 'shadow' | 'on';

export const CALL_SETTINGS_STORAGE_KEY = 'nova-call-settings';

interface Stored {
  bargeIn?: unknown;
  vadMode?: unknown;
  bargeInMode?: unknown;
  smartBargeInDryRun?: unknown;
  earMode?: unknown;
  schema?: unknown;
}

/** v2 changed the barge-in default; v3 changes Ear mode from off to on. */
const SETTINGS_SCHEMA = 3;
/** First schema whose stored `bargeInMode` is an explicit user choice (v1 stored the old default). */
const BARGE_IN_MODE_MIN_SCHEMA = 2;

function read(): {
  bargeIn: boolean;
  vadMode: VadMode;
  bargeInMode: BargeInMode;
  smartBargeInDryRun: boolean;
  earMode: EarMode;
} {
  const fallback = {
    bargeIn: true,
    vadMode: 'auto' as VadMode,
    bargeInMode: 'smart' as BargeInMode,
    smartBargeInDryRun: false,
    earMode: 'on' as EarMode,
  };
  try {
    const raw = localStorage.getItem(CALL_SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Stored | null;
    return {
      bargeIn: typeof parsed?.bargeIn === 'boolean' ? parsed.bargeIn : fallback.bargeIn,
      vadMode: parsed?.vadMode === 'rms' ? 'rms' : 'auto',
      bargeInMode:
        typeof parsed?.schema === 'number' && parsed.schema >= BARGE_IN_MODE_MIN_SCHEMA
          ? parsed.bargeInMode === 'classic'
            ? 'classic'
            : 'smart'
          : 'smart',
      smartBargeInDryRun:
        typeof parsed?.smartBargeInDryRun === 'boolean'
          ? parsed.smartBargeInDryRun
          : fallback.smartBargeInDryRun,
      earMode:
        parsed?.schema === SETTINGS_SCHEMA
          ? parsed.earMode === 'off' || parsed.earMode === 'shadow' || parsed.earMode === 'on'
            ? parsed.earMode
            : fallback.earMode
          : parsed?.earMode === 'shadow' || parsed?.earMode === 'on'
            ? parsed.earMode
            : fallback.earMode,
    };
  } catch {
    return fallback;
  }
}

/**
 * Phone-call behaviour: interrupting Nova by speaking, and which voice detector to use.
 * Barge-in is ON by default. Storage failures fall back to defaults.
 */
export class CallSettingsStore {
  private initial = read();
  bargeIn = $state<boolean>(this.initial.bargeIn);
  vadMode = $state<VadMode>(this.initial.vadMode);
  bargeInMode = $state<BargeInMode>(this.initial.bargeInMode);
  smartBargeInDryRun = $state<boolean>(this.initial.smartBargeInDryRun);
  earMode = $state<EarMode>(this.initial.earMode);

  setBargeIn(value: boolean) {
    this.bargeIn = value;
    this.persist();
  }

  setVadMode(mode: VadMode) {
    this.vadMode = mode;
    this.persist();
  }

  setBargeInMode(mode: BargeInMode) {
    this.bargeInMode = mode;
    this.bargeIn = true;
    this.persist();
  }

  setSmartBargeInDryRun(value: boolean) {
    this.smartBargeInDryRun = value;
    this.persist();
  }

  setEarMode(mode: EarMode) {
    this.earMode = mode;
    this.persist();
  }

  private persist() {
    try {
      localStorage.setItem(
        CALL_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          schema: SETTINGS_SCHEMA,
          bargeIn: this.bargeIn,
          vadMode: this.vadMode,
          bargeInMode: this.bargeInMode,
          smartBargeInDryRun: this.smartBargeInDryRun,
          earMode: this.earMode,
        }),
      );
    } catch {
      // Storage can be unavailable; the choice then lasts for this session only.
    }
  }
}

export const callSettings = new CallSettingsStore();
