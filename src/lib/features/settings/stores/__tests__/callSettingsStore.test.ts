import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALL_SETTINGS_STORAGE_KEY, CallSettingsStore } from '../callSettingsStore.svelte';

describe('CallSettingsStore', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('defaults: barge-in on, automatic detector', () => {
    const s = new CallSettingsStore();
    expect(s.bargeIn).toBe(true);
    expect(s.vadMode).toBe('auto');
    expect(s.earMode).toBe('off');
  });

  it('persists and restores both settings', () => {
    const s = new CallSettingsStore();
    s.setBargeIn(true);
    s.setVadMode('rms');
    expect(JSON.parse(localStorage.getItem(CALL_SETTINGS_STORAGE_KEY) ?? '{}')).toEqual({
      schema: 2,
      bargeIn: true,
      vadMode: 'rms',
      bargeInMode: 'smart',
      smartBargeInDryRun: false,
      earMode: 'off',
    });
    const again = new CallSettingsStore();
    expect(again.bargeIn).toBe(true);
    expect(again.vadMode).toBe('rms');
  });

  it('preserves an explicit off choice', () => {
    const s = new CallSettingsStore();
    s.setBargeIn(false);
    expect(new CallSettingsStore().bargeIn).toBe(false);
  });

  it('ignores corrupt stored values', () => {
    localStorage.setItem(CALL_SETTINGS_STORAGE_KEY, '{nope');
    expect(new CallSettingsStore().bargeIn).toBe(true);
    localStorage.setItem(
      CALL_SETTINGS_STORAGE_KEY,
      JSON.stringify({ bargeIn: 'yes', vadMode: 'x' }),
    );
    const s = new CallSettingsStore();
    expect(s.bargeIn).toBe(true);
    expect(s.vadMode).toBe('auto');
  });

  it('defaults to smart barge-in and keeps an explicit classic choice', () => {
    const s = new CallSettingsStore();
    expect(s.bargeInMode).toBe('smart');
    s.setBargeInMode('classic');
    s.setSmartBargeInDryRun(true);
    expect(new CallSettingsStore().bargeInMode).toBe('classic');
    expect(new CallSettingsStore().smartBargeInDryRun).toBe(true);
  });

  it('migrates the old stored classic default to smart once', () => {
    localStorage.setItem(
      CALL_SETTINGS_STORAGE_KEY,
      JSON.stringify({ bargeIn: true, vadMode: 'auto', bargeInMode: 'classic' }),
    );
    const s = new CallSettingsStore();
    expect(s.bargeInMode).toBe('smart');
    s.setBargeInMode('classic');
    expect(new CallSettingsStore().bargeInMode).toBe('classic');
  });

  it('defaults Ear Mode to off and persists valid choices', () => {
    const s = new CallSettingsStore();
    expect(s.earMode).toBe('off');
    s.setEarMode('shadow');
    expect(new CallSettingsStore().earMode).toBe('shadow');
    s.setEarMode('on');
    expect(new CallSettingsStore().earMode).toBe('on');
  });

  it('defaults invalid stored Ear Mode values to off', () => {
    localStorage.setItem(CALL_SETTINGS_STORAGE_KEY, JSON.stringify({ earMode: 'answer' }));
    expect(new CallSettingsStore().earMode).toBe('off');
  });

  it('keeps Ear Mode, barge-in mode, and dry-run independent', () => {
    const s = new CallSettingsStore();
    s.setEarMode('on');
    expect(s.bargeInMode).toBe('smart');
    expect(s.smartBargeInDryRun).toBe(false);

    s.setBargeInMode('classic');
    s.setBargeInMode('smart');
    s.setSmartBargeInDryRun(true);
    s.setEarMode('shadow');
    expect(s.earMode).toBe('shadow');
    expect(s.bargeInMode).toBe('smart');
    expect(s.smartBargeInDryRun).toBe(true);
  });

  it('keeps the choice for the session when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const s = new CallSettingsStore();
    expect(() => s.setBargeIn(true)).not.toThrow();
    expect(s.bargeIn).toBe(true);
  });
});
