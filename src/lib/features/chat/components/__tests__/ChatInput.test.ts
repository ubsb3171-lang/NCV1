import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import ChatInput from '../ChatInput.svelte';

describe('ChatInput', () => {
  afterEach(() => cleanup());

  it('renders the streaming stop button with its icon and gesture hover class', () => {
    const { container } = render(ChatInput, {
      inputValue: '',
      isLoading: true,
      onSend: vi.fn(),
      onInputChange: vi.fn(),
    });

    const stopButton = container.querySelector<HTMLButtonElement>('.stop-btn');
    expect(stopButton).not.toBeNull();
    expect(stopButton?.classList.contains('gesture-hoverable')).toBe(true);
    expect(stopButton?.querySelector('svg')).not.toBeNull();
    expect(getComputedStyle(stopButton!).display).not.toBe('none');
  });
});
