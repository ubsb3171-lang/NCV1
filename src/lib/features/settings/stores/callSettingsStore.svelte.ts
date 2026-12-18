export type VadMode = 'auto' | 'rms';
export type BargeInMode = 'classic' | 'smart';

export const CALL_SETTINGS_STORAGE_KEY = 'nova-call-settings';

interface Stored {
  bargeIn?: unknown;
  vadMode?: unknown;
  bargeInMode?: unknown;
  smartBargeInDryRun?: unknown;
}

function read(): {
  bargeIn: boolean;
  vadMode: VadMode;
  bargeInMode: BargeInMode;
  smartBargeInDryRun: boolean;
} {
  const fallback = {
    bargeIn: true,
    vadMode: 'auto' as VadMode,
    bargeInMode: 'classic' as BargeInMode,
    smartBargeInDryRun: false,
  };
  try {
    const raw = localStorage.getItem(CALL_SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Stored | null;
    return {
      bargeIn: typeof parsed?.bargeIn === 'boolean' ? parsed.bargeIn : fallback.bargeIn,
      vadMode: parsed?.vadMode === 'rms' ? 'rms' : 'auto',
      bargeInMode: parsed?.bargeInMode === 'smart' ? 'smart' : 'classic',
      smartBargeInDryRun:
        typeof parsed?.smartBargeInDryRun === 'boolean'
          ? parsed.smartBargeInDryRun
          : fallback.smartBargeInDryRun,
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

  private persist() {
    try {
      localStorage.setItem(
        CALL_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          bargeIn: this.bargeIn,
          vadMode: this.vadMode,
          bargeInMode: this.bargeInMode,
          smartBargeInDryRun: this.smartBargeInDryRun,
        }),
      );
    } catch {
      // Storage can be unavailable; the choice then lasts for this session only.
    }
  }
}

export const callSettings = new CallSettingsStore();
