import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VOICE_SETTINGS_STORAGE_KEY, VoiceSettingsStore } from '../voiceSettingsStore.svelte';

describe('VoiceSettingsStore', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('defaults to Live STT', () => {
    expect(new VoiceSettingsStore().sttMode).toBe('live');
  });

  it('persists the chosen STT mode and restores it', () => {
    new VoiceSettingsStore().setSttMode('local');
    expect(JSON.parse(localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY) ?? '{}')).toEqual({
      sttMode: 'local',
    });
    expect(new VoiceSettingsStore().sttMode).toBe('local');
  });

  it('ignores corrupt or unknown stored values', () => {
    localStorage.setItem(VOICE_SETTINGS_STORAGE_KEY, '{not json');
    expect(new VoiceSettingsStore().sttMode).toBe('live');
    localStorage.setItem(VOICE_SETTINGS_STORAGE_KEY, JSON.stringify({ sttMode: 'banana' }));
    expect(new VoiceSettingsStore().sttMode).toBe('live');
  });

  it('keeps the choice for the session when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const store = new VoiceSettingsStore();
    expect(() => store.setSttMode('local')).not.toThrow();
    expect(store.sttMode).toBe('local');
  });
});
