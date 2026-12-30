import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

const api = vi.hoisted(() => ({
  getApiKey: vi.fn(),
  saveApiKey: vi.fn(),
  testApiKey: vi.fn(),
}));

vi.mock('$lib/features/chat/services/geminiService', () => api);

import KeysSettings from '../KeysSettings.svelte';

describe('KeysSettings', () => {
  beforeEach(() => {
    api.getApiKey.mockResolvedValue(null);
    api.saveApiKey.mockResolvedValue(undefined);
    api.testApiKey.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('maps API-key errors and leaves them visible instead of auto-hiding', async () => {
    const rawKey = `AIzaSyA${'2'.repeat(30)}`;
    api.testApiKey.mockResolvedValue({
      valid: false,
      error: `HTTP 403: Invalid API key key=${rawKey}`,
    });
    const timerSpy = vi.spyOn(globalThis, 'setTimeout');
    render(KeysSettings);

    await fireEvent.input(screen.getByLabelText('Gemini API Key'), {
      target: { value: 'invalid-key' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));

    const message = await screen.findByText(/API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။/);
    expect(message.textContent).toContain('API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။');
    expect(document.body.textContent).not.toContain(rawKey);
    expect(timerSpy.mock.calls.some(([, delay]) => delay === 6000)).toBe(false);
  });

  it('cancels an earlier success timer before showing a persistent API-key error', async () => {
    api.testApiKey
      .mockResolvedValueOnce({ valid: true })
      .mockResolvedValueOnce({ valid: false, error: 'HTTP 403: Invalid API key' });
    const timerSpy = vi.spyOn(globalThis, 'setTimeout');
    const clearTimerSpy = vi.spyOn(globalThis, 'clearTimeout');
    render(KeysSettings);
    const input = screen.getByLabelText('Gemini API Key');

    await fireEvent.input(input, { target: { value: 'valid-key' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
    await screen.findByText('✓ Connected & saved securely');
    const successTimerIndex = timerSpy.mock.calls.findIndex(([, delay]) => delay === 6000);
    const successTimer = timerSpy.mock.results[successTimerIndex]?.value;

    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: 'invalid-key' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
    const error = await screen.findByText(/API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။/);

    expect(successTimer).toBeDefined();
    expect(clearTimerSpy).toHaveBeenCalledWith(successTimer);
    expect(error.textContent).toContain('API key မမှန်ပါ။ Settings မှာ ပြန်စစ်ပေးပါ။');
  });
});
