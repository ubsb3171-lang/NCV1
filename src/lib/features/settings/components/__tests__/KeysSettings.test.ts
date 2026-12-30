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
});
