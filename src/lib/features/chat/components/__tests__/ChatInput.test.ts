import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import ChatInput from '../ChatInput.svelte';

describe('ChatInput', () => {
  afterEach(() => cleanup());

  it('renders the streaming stop button with its icon and gesture hover class', () => {
    const onStop = vi.fn();
    const { container } = render(ChatInput, {
      inputValue: '',
      isLoading: true,
      onSend: vi.fn(),
      onInputChange: vi.fn(),
      onStop,
      onOpenPaste: vi.fn(),
    });

    const stopButton = container.querySelector<HTMLButtonElement>('.stop-btn');
    expect(stopButton).not.toBeNull();
    expect(stopButton?.classList.contains('gesture-hoverable')).toBe(true);
    expect(stopButton?.querySelector('svg')).not.toBeNull();
    expect(stopButton?.getAttribute('aria-label')).toBe('Stop generation');
    expect(stopButton?.textContent?.trim()).toBe('');
    expect(getComputedStyle(stopButton!).display).not.toBe('none');
    fireEvent.click(stopButton!);
    expect(onStop).toHaveBeenCalledOnce();
  });

  it('keeps the textarea enabled and Enter does not send while generating', () => {
    const onSend = vi.fn();
    const onInputChange = vi.fn();
    const { container } = render(ChatInput, {
      inputValue: 'draft',
      isLoading: true,
      onSend,
      onInputChange,
      onStop: vi.fn(),
      onOpenPaste: vi.fn(),
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '.composer-controls > textarea:not(.compact-mirror)',
    );
    expect(textarea).not.toBeNull();
    expect(textarea?.disabled).toBe(false);
    expect(textarea?.getAttribute('placeholder')).toBe('Write a message...');
    expect(container.querySelector('.char-count')).toBeNull();

    fireEvent.input(textarea!, { target: { value: 'draft while waiting' } });
    fireEvent.keyDown(textarea!, { key: 'Enter' });

    expect(onInputChange).toHaveBeenCalledWith('draft while waiting');
    expect(onSend).not.toHaveBeenCalled();
    expect(textarea?.value).toBe('draft while waiting');
  });
});
