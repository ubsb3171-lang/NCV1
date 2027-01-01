import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));

import ErrorLogSettings from '../ErrorLogSettings.svelte';

describe('ErrorLogSettings', () => {
  const writeText = vi.fn();

  beforeEach(() => {
    mocks.invoke.mockReset();
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => cleanup());

  it('copies only the safe lines returned by the Rust command', async () => {
    mocks.invoke.mockResolvedValue(['12.345 E_FRONTEND_ERROR app']);
    render(ErrorLogSettings);

    await fireEvent.click(screen.getByRole('button', { name: 'Log ကူးယူမည်' }));

    const status = await screen.findByRole('status');
    expect(mocks.invoke).toHaveBeenCalledWith('get_recent_error_logs');
    expect(writeText).toHaveBeenCalledWith('12.345 E_FRONTEND_ERROR app');
    expect(status.textContent).toContain('1 log lines copied.');
  });

  it('shows a safe failure notice if log retrieval or copy fails', async () => {
    mocks.invoke.mockRejectedValue(new Error('private log data'));
    render(ErrorLogSettings);

    await fireEvent.click(screen.getByRole('button', { name: 'Log ကူးယူမည်' }));

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Log ကူးယူမရပါ။ ပြန်ကြိုးစားပါ။');
    expect(document.body.textContent).not.toContain('private log data');
  });
});
