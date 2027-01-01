import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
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

  it('keeps Shift+Enter available for new lines and allows textarea scrolling', () => {
    const onSend = vi.fn();
    const { container } = render(ChatInput, {
      inputValue: 'first line',
      isLoading: false,
      onSend,
      onInputChange: vi.fn(),
      onStop: vi.fn(),
      onOpenPaste: vi.fn(),
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      '.composer-controls > textarea:not(.compact-mirror)',
    );
    expect(textarea).not.toBeNull();

    const shiftEnter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      shiftKey: true,
    });
    textarea!.dispatchEvent(shiftEnter);

    expect(shiftEnter.defaultPrevented).toBe(false);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('shows a textarea scrollbar only after content exceeds its five-line height', async () => {
    const props = {
      inputValue: '',
      isLoading: false,
      onSend: vi.fn(),
      onInputChange: vi.fn(),
      onStop: vi.fn(),
      onOpenPaste: vi.fn(),
    };
    const { container, rerender } = render(ChatInput, props);
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '.composer-controls > textarea:not(.compact-mirror)',
    );
    expect(textarea).not.toBeNull();
    expect(textarea?.classList.contains('scrollable')).toBe(false);

    Object.defineProperty(textarea!, 'scrollHeight', {
      configurable: true,
      get: () => 110,
    });
    await rerender({ ...props, inputValue: 'one\ntwo\nthree\nfour\nfive' });
    await waitFor(() => expect(textarea?.classList.contains('scrollable')).toBe(false));

    Object.defineProperty(textarea!, 'scrollHeight', {
      configurable: true,
      get: () => 140,
    });
    await rerender({ ...props, inputValue: 'one\ntwo\nthree\nfour\nfive\nsix' });
    await waitFor(() => expect(textarea?.classList.contains('scrollable')).toBe(true));
  });

  it('scrolls overflowing textarea content with pixel and line wheel deltas', () => {
    const { container } = render(ChatInput, {
      inputValue: 'line one\nline two',
      isLoading: false,
      onSend: vi.fn(),
      onInputChange: vi.fn(),
      onStop: vi.fn(),
      onOpenPaste: vi.fn(),
    });
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '.composer-controls > textarea:not(.compact-mirror)',
    );
    expect(textarea).not.toBeNull();
    Object.defineProperty(textarea!, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(textarea!, 'scrollHeight', { configurable: true, value: 300 });
    textarea!.scrollTop = 40;

    const trackpadWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 18,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    });
    textarea!.dispatchEvent(trackpadWheel);
    expect(trackpadWheel.defaultPrevented).toBe(true);
    expect(textarea!.scrollTop).toBe(58);

    const mouseWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 2,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
    });
    textarea!.dispatchEvent(mouseWheel);
    expect(mouseWheel.defaultPrevented).toBe(true);
    expect(textarea!.scrollTop).toBe(98);
  });

  it('returns focus to the textarea after clicking Send', async () => {
    const onSend = vi.fn();
    const { container } = render(ChatInput, {
      inputValue: 'send this',
      isLoading: false,
      onSend,
      onInputChange: vi.fn(),
      onStop: vi.fn(),
      onOpenPaste: vi.fn(),
    });
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '.composer-controls > textarea:not(.compact-mirror)',
    );
    const sendButton = container.querySelector<HTMLButtonElement>('.send-btn');
    expect(textarea).not.toBeNull();
    expect(sendButton).not.toBeNull();

    sendButton!.focus();
    await fireEvent.click(sendButton!);
    await waitFor(() => expect(document.activeElement).toBe(textarea));
    expect(onSend).toHaveBeenCalledWith('send this', []);
  });

  it('truncates paste previews without splitting grapheme clusters', () => {
    const previewText = `${'👩🏽‍💻'.repeat(70)}\nline 2\nline 3\nline 4\nline 5`;
    const { container } = render(ChatInput, {
      inputValue: '',
      isLoading: false,
      onSend: vi.fn(),
      onInputChange: vi.fn(),
      onStop: vi.fn(),
      onOpenPaste: vi.fn(),
    });
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '.composer-controls > textarea:not(.compact-mirror)',
    );

    fireEvent.paste(textarea!, {
      clipboardData: { getData: () => previewText },
    });

    const attachments = container.querySelector<HTMLElement>('.pasted-attachments');
    expect(attachments?.getAttribute('role')).toBe('region');
    expect(attachments?.getAttribute('tabindex')).toBe('0');
    expect(container.querySelector('.pasted-preview')?.textContent).toBe(`${'👩🏽‍💻'.repeat(59)}…`);

    Object.defineProperty(attachments!, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(attachments!, 'scrollWidth', { configurable: true, value: 300 });
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 30 });
    attachments!.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(attachments!.scrollLeft).toBe(30);

    attachments!.scrollLeft = 200;
    const edgeWheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 30 });
    attachments!.dispatchEvent(edgeWheel);
    expect(edgeWheel.defaultPrevented).toBe(false);
  });
});
