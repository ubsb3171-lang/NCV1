import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import VadSettings from '../VadSettings.svelte';
import {
  devRecorderSettings,
  setDevRecorderEnabled,
  setDevRecorderLanguage,
  setDevRecorderTag,
} from '$lib/features/voice/stores/devRecorderSettings.svelte';

describe('VadSettings developer recorder', () => {
  beforeEach(() => {
    localStorage.clear();
    setDevRecorderEnabled(false);
    setDevRecorderTag('Unknown');
    setDevRecorderLanguage('n-a');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('initializes recorder metadata controls from the shared settings store', () => {
    setDevRecorderEnabled(true);
    setDevRecorderTag('Owner');
    setDevRecorderLanguage('Burmese');
    render(VadSettings);

    expect((screen.getByLabelText('Tag') as HTMLSelectElement).value).toBe('Owner');
    expect((screen.getByLabelText('Language') as HTMLSelectElement).value).toBe('Burmese');
  });

  it('updates the shared enabled setting from Settings without a reload', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(VadSettings);
    const recorderToggle = screen.getByRole('checkbox', { name: 'Dev recorder' });

    await fireEvent.click(recorderToggle);
    await fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(devRecorderSettings.enabled).toBe(true);
    await fireEvent.click(recorderToggle);
    expect(devRecorderSettings.enabled).toBe(false);
  });

  it('requires an in-page confirmation before enabling recordings', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(VadSettings);
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Dev recorder' }));

    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(devRecorderSettings.enabled).toBe(false);
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(devRecorderSettings.enabled).toBe(false);

    await fireEvent.click(screen.getByRole('checkbox', { name: 'Dev recorder' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(devRecorderSettings.enabled).toBe(true);
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('keeps technical voice terms inside the collapsed Advanced section', () => {
    render(VadSettings);
    const advanced = screen.getByText('Advanced').closest('details');

    expect(advanced).not.toBeNull();
    expect(advanced?.open).toBe(false);
    expect(advanced?.textContent).toContain('Shadow');
    expect(advanced?.textContent).toContain('fail open');
    expect(advanced?.textContent).toContain('dBFS');
    expect(advanced?.textContent).toContain('p10');
    expect(advanced?.textContent).toContain('AGC');
    expect(screen.getByRole('button', { name: 'Parallel' })).toBeTruthy();
  });
});
