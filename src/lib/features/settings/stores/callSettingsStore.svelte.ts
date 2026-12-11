export type VadMode = 'auto' | 'rms';

export const CALL_SETTINGS_STORAGE_KEY = 'nova-call-settings';

interface Stored {
  bargeIn?: unknown;
  vadMode?: unknown;
}

function read(): { bargeIn: boolean; vadMode: VadMode } {
  const fallback = { bargeIn: false, vadMode: 'auto' as VadMode };
  try {
    const raw = localStorage.getItem(CALL_SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Stored | null;
    return {
      bargeIn: parsed?.bargeIn === true,
      vadMode: parsed?.vadMode === 'rms' ? 'rms' : 'auto',
    };
  } catch {
    return fallback;
  }
}

/**
 * Phone-call behaviour: interrupting Nova by speaking, and which voice detector to use.
 * Barge-in is OFF by default: with laptop speakers Nova's own voice can be picked up by the mic,
 * so the user opts in (best with headphones). Storage failures fall back to defaults.
 */
export class CallSettingsStore {
  private initial = read();
  bargeIn = $state<boolean>(this.initial.bargeIn);
  vadMode = $state<VadMode>(this.initial.vadMode);

  setBargeIn(value: boolean) {
    this.bargeIn = value;
    this.persist();
  }

  setVadMode(mode: VadMode) {
    this.vadMode = mode;
    this.persist();
  }

  private persist() {
    try {
      localStorage.setItem(
        CALL_SETTINGS_STORAGE_KEY,
        JSON.stringify({ bargeIn: this.bargeIn, vadMode: this.vadMode }),
      );
    } catch {
      // Storage can be unavailable; the choice then lasts for this session only.
    }
  }
}

export const callSettings = new CallSettingsStore();
