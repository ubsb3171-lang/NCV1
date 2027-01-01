import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VOICE_SETTINGS_STORAGE_KEY, VoiceSettingsStore } from '../voiceSettingsStore.svelte';

describe('VoiceSettingsStore', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('defaults to Live STT', () => {
    const store = new VoiceSettingsStore();
    expect(store.sttMode).toBe('live');
    expect(store.allowCloudStt).toBe(true);
    expect(store.captureFloorEnabled).toBe(true);
    expect(store.captureFloorAuto).toBe(true);
    expect(store.speakerIdEnabled).toBe(false);
  });

  it('persists allowCloudStt independently', () => {
    const store = new VoiceSettingsStore();
    store.setAllowCloudStt(false);
    expect(store.allowCloudStt).toBe(false);
    expect(new VoiceSettingsStore().allowCloudStt).toBe(false);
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

  it('persists and clamps Capture Floor settings', () => {
    const store = new VoiceSettingsStore();
    store.setCaptureFloorEnabled(true);
    store.setCaptureFloorAuto(false);
    store.setCaptureFloorDb(-100);
    store.setMicrophoneDevice('mic-1');
    store.setAutoGainControl(false);

    const restored = new VoiceSettingsStore();
    expect(restored.captureFloorEnabled).toBe(true);
    expect(restored.captureFloorAuto).toBe(false);
    expect(restored.captureFloorDb).toBe(-70);
    expect(restored.microphoneDeviceId).toBe('mic-1');
    expect(restored.autoGainControl).toBe(false);
  });

  it('persists the Speaker ID toggle and defaults it to Off', () => {
    const store = new VoiceSettingsStore();
    store.setSpeakerIdEnabled(true);
    expect(new VoiceSettingsStore().speakerIdEnabled).toBe(true);
    expect(JSON.parse(localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY) ?? '{}')).toEqual({
      sttMode: 'live',
      speakerIdEnabled: true,
    });
  });

  it('defaults malformed settings safely and clamps stored floor values', () => {
    localStorage.setItem(
      VOICE_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        captureFloorEnabled: 'yes',
        captureFloorDb: -100,
        autoGainControl: 'false',
      }),
    );
    const store = new VoiceSettingsStore();
    expect(store.captureFloorEnabled).toBe(true);
    expect(store.captureFloorDb).toBe(-70);
    expect(store.autoGainControl).toBe(true);
  });

  it('migrates a legacy Capture Floor off default to Adaptive on', () => {
    localStorage.setItem(
      VOICE_SETTINGS_STORAGE_KEY,
      JSON.stringify({ captureFloorEnabled: false, captureFloorAuto: true }),
    );
    const restored = new VoiceSettingsStore();
    expect(restored.captureFloorEnabled).toBe(true);
    expect(restored.captureFloorAuto).toBe(true);

    restored.setCaptureFloorEnabled(false);
    expect(new VoiceSettingsStore().captureFloorEnabled).toBe(false);
  });

  it('preserves new-schema Capture Floor off and defaults corrupt storage to Adaptive on', () => {
    localStorage.setItem(
      VOICE_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        captureFloorSchema: 1,
        captureFloorEnabled: false,
        captureFloorAuto: true,
      }),
    );
    expect(new VoiceSettingsStore().captureFloorEnabled).toBe(false);

    localStorage.setItem(VOICE_SETTINGS_STORAGE_KEY, '{not json');
    const restored = new VoiceSettingsStore();
    expect(restored.captureFloorEnabled).toBe(true);
    expect(restored.captureFloorAuto).toBe(true);
  });

  it('invalidates and disables calibrated floors when microphone settings change', () => {
    const store = new VoiceSettingsStore();
    store.setCalibratedCaptureFloorDb(-35);
    store.setCaptureFloorEnabled(true);
    store.setAutoGainControl(false);
    expect(store.calibratedCaptureFloorDb).toBe(null);
    expect(store.captureFloorCalibrationInvalidated).toBe(true);
    expect(store.captureFloorEnabled).toBe(false);
    store.setCaptureFloorEnabled(true);
    expect(store.captureFloorEnabled).toBe(false);

    store.setCaptureFloorDb(-40);
    expect(store.captureFloorCalibrationInvalidated).toBe(false);
    expect(store.captureFloorEnabled).toBe(false);
  });
});
