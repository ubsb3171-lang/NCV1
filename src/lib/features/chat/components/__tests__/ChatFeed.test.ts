import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import ChatFeed from '../ChatFeed.svelte';
import { chatState } from '$lib/features/chat/stores/chatStore.svelte';
import { uiState } from '$lib/stores/uiStore.svelte';

describe('ChatFeed error actions', () => {
  afterEach(() => {
    cleanup();
    uiState.isSettingsOpen = false;
    vi.restoreAllMocks();
  });

  it('keeps details collapsed and provides Settings and Retry actions', async () => {
    const retry = vi.spyOn(chatState, 'retryLastAnswer').mockResolvedValue();
    const { container } = render(ChatFeed, {
      messages: [
        {
          type: 'assistant',
          text: 'partial answer',
          status: 'error',
          notice: 'Gemini API key မထည့်ရသေးပါ။',
          errorDetails: 'Missing key',
          requiresSettings: true,
        },
      ],
      isLoading: false,
    });

    const details = container.querySelector('details');
    expect(details?.open).toBe(false);
    expect(screen.getByText('အသေးစိတ်')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'Settings ဖွင့်မည်' }));
    expect(uiState.isSettingsOpen).toBe(true);

    await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('copies error text, notice, and redacted details separated by blank lines', async () => {
    const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      render(ChatFeed, {
        messages: [
          {
            type: 'assistant',
            text: 'Partial response',
            status: 'error',
            notice: 'Friendly notice',
            errorDetails: 'Redacted detail [REDACTED]',
          },
        ],
        isLoading: false,
      });

      await fireEvent.click(screen.getByRole('button', { name: 'Copy response' }));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(
          'Partial response\n\nFriendly notice\n\nRedacted detail [REDACTED]',
        ),
      );
    } finally {
      if (previousClipboard) {
        Object.defineProperty(navigator, 'clipboard', previousClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });

  it.each([
    ['normal', { type: 'assistant' as const, text: 'Complete answer' }],
    [
      'stopped',
      {
        type: 'assistant' as const,
        text: 'Partial answer',
        status: 'stopped' as const,
        notice: 'Stopped notice',
        errorDetails: 'Stopped details',
      },
    ],
  ])('copies only the response text for %s replies', async (_label, message) => {
    const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      render(ChatFeed, { messages: [message], isLoading: false });

      await fireEvent.click(screen.getByRole('button', { name: 'Copy response' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(message.text));
    } finally {
      if (previousClipboard) {
        Object.defineProperty(navigator, 'clipboard', previousClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });

  it('keeps assistant action icons ordered and enables Read aloud', () => {
    render(ChatFeed, {
      messages: [{ type: 'assistant', text: 'answer', timestamp: Date.now() }],
      isLoading: false,
    });

    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Copy response', 'Read aloud', 'Retry']);
    expect(screen.getByRole('button', { name: 'Read aloud' }).hasAttribute('disabled')).toBe(false);
  });

  it('keeps assistant icons visible and reveals the timestamp only on hover', () => {
    const { container } = render(ChatFeed, {
      messages: [{ type: 'assistant', text: 'answer', timestamp: Date.now() }],
      isLoading: false,
    });

    const actions = container.querySelector('.assistant-actions');
    const timestamp = container.querySelector('.timestamp-on-hover');
    expect(actions?.classList.contains('assistant-actions')).toBe(true);
    expect(actions?.querySelectorAll('button')).toHaveLength(3);
    expect(timestamp).not.toBeNull();
    expect(timestamp?.classList.contains('timestamp-on-hover')).toBe(true);
    expect(screen.getByRole('button', { name: 'Copy response' }).getAttribute('title')).toBe(
      'Copy response',
    );
    expect(
      screen.getByRole('button', { name: 'Read aloud' }).parentElement?.getAttribute('title'),
    ).toBe('Read aloud');
  });

  it('disables Read aloud for errors and during a phone call', () => {
    const { rerender } = render(ChatFeed, {
      messages: [{ type: 'assistant', text: 'answer', status: 'error' }],
      isLoading: false,
    });
    expect(screen.getByRole('button', { name: 'Read aloud' }).hasAttribute('disabled')).toBe(true);

    uiState.isVoiceCallOpen = true;
    rerender({
      messages: [{ type: 'assistant', text: 'answer' }],
      isLoading: false,
    });
    const phoneButton = screen.getByRole('button', {
      name: 'Unavailable during a phone call',
    });
    expect(phoneButton.hasAttribute('disabled')).toBe(true);
    expect(phoneButton.getAttribute('title')).toBe('Unavailable during a phone call');
  });

  it('uses the same icon style for user actions while keeping them hover-only', () => {
    const { container } = render(ChatFeed, {
      messages: [{ type: 'user', text: 'question', timestamp: Date.now() }],
      isLoading: false,
    });

    const actions = container.querySelector('.user-actions');
    const buttons = Array.from(actions?.querySelectorAll('button') ?? []);
    expect(actions?.classList.contains('assistant-actions')).toBe(false);
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Copy message',
      'Edit',
    ]);
    expect(buttons.every((button) => button.classList.contains('icon-action'))).toBe(true);
    expect(buttons.every((button) => button.textContent?.trim() === '')).toBe(true);
    expect(buttons[1].querySelectorAll('path')).toHaveLength(1);
  });

  it('renders Edit for every user message and disables it while loading', () => {
    const { container } = render(ChatFeed, {
      messages: [
        { type: 'user', text: 'First question' },
        { type: 'assistant', text: 'First answer' },
        { type: 'user', text: 'Second question' },
        { type: 'assistant', text: 'Second answer' },
      ],
      isLoading: true,
    });

    const editButtons = Array.from(
      container.querySelectorAll('.user-actions button[aria-label="Edit"]'),
    );
    expect(editButtons).toHaveLength(2);
    expect(editButtons.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(container.querySelectorAll('.version-nav')).toHaveLength(0);
  });

  it('shows version navigation for the latest user turn and selects another version', async () => {
    const onSelectVersion = vi.fn();
    render(ChatFeed, {
      messages: [
        {
          type: 'user',
          text: 'Revised prompt',
          selectedTurnVersion: 1,
          turnVersions: [
            {
              user: { text: 'Original prompt' },
              assistant: { text: 'Original answer' },
            },
            {
              user: { text: 'Revised prompt' },
              assistant: { text: 'Revised answer' },
            },
          ],
        },
        { type: 'assistant', text: 'Revised answer' },
      ],
      isLoading: false,
      onSelectVersion,
    });

    expect(screen.getByText('2/2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next version' }).hasAttribute('disabled')).toBe(
      true,
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Previous version' }));
    expect(onSelectVersion).toHaveBeenCalledWith(0, 0);
  });

  it('keeps assistant icons available while a response is loading', () => {
    const { container } = render(ChatFeed, {
      messages: [
        { type: 'user', text: 'prompt', timestamp: Date.now() },
        { type: 'assistant', text: 'partial answer', timestamp: Date.now() },
      ],
      isLoading: true,
    });

    const actionRows = Array.from(container.querySelectorAll('.msg-actions'));
    expect(actionRows).toHaveLength(2);
    expect(actionRows.every((row) => row.classList.contains('loading'))).toBe(true);
    expect(actionRows[0].getAttribute('aria-hidden')).toBe('true');
    expect(actionRows[1].getAttribute('aria-hidden')).toBeNull();
    expect(actionRows[1].classList.contains('assistant-actions')).toBe(true);
  });

  it('scrolls the conversation with wheel and focused keyboard input', async () => {
    const { container } = render(ChatFeed, {
      messages: [{ type: 'assistant', text: 'answer' }],
      isLoading: false,
    });
    const feed = container.querySelector<HTMLElement>('.terminal-feed');
    expect(feed?.getAttribute('tabindex')).toBe('0');
    expect(feed?.getAttribute('aria-label')).toBe('Conversation messages');
    expect(feed).not.toBeNull();
    Object.defineProperty(feed!, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(feed!, 'scrollHeight', { configurable: true, value: 500 });
    feed!.scrollTop = 100;

    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 30 });
    feed!.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(feed!.scrollTop).toBe(130);

    feed!.focus();
    const pageDown = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'PageDown',
    });
    feed!.dispatchEvent(pageDown);
    expect(pageDown.defaultPrevented).toBe(true);
    expect(feed!.scrollTop).toBe(220);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Scroll to bottom' })).toBeTruthy(),
    );
    expect(screen.getByRole('button', { name: 'Scroll to bottom' }).getAttribute('title')).toBe(
      'Scroll to bottom',
    );
  });

  it('keeps table wheel axes independent and scrolls both axes on diagonal input', () => {
    const { container } = render(ChatFeed, {
      messages: [
        {
          type: 'assistant',
          text: ['| A | B |', '| --- | --- |', '| one | two |'].join('\n'),
        },
      ],
      isLoading: false,
    });
    const feed = container.querySelector<HTMLElement>('.terminal-feed');
    const tableScroll = container.querySelector<HTMLElement>('.table-scroll');
    expect(tableScroll?.getAttribute('tabindex')).toBe('0');
    expect(tableScroll?.getAttribute('role')).toBe('region');
    expect(tableScroll).not.toBeNull();
    Object.defineProperty(feed!, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(feed!, 'scrollHeight', { configurable: true, value: 500 });
    Object.defineProperty(tableScroll!, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(tableScroll!, 'scrollWidth', { configurable: true, value: 500 });
    tableScroll!.scrollLeft = 10;

    const verticalWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 30,
    });
    tableScroll!.dispatchEvent(verticalWheel);
    expect(verticalWheel.defaultPrevented).toBe(true);
    expect(tableScroll!.scrollLeft).toBe(10);
    expect(feed!.scrollTop).toBe(30);

    const horizontalWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaX: 30,
    });
    tableScroll!.dispatchEvent(horizontalWheel);
    expect(horizontalWheel.defaultPrevented).toBe(true);
    expect(tableScroll!.scrollLeft).toBe(40);
    expect(feed!.scrollTop).toBe(30);

    const diagonalWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaX: 20,
      deltaY: 10,
    });
    tableScroll!.dispatchEvent(diagonalWheel);
    expect(diagonalWheel.defaultPrevented).toBe(true);
    expect(tableScroll!.scrollLeft).toBe(60);
    expect(feed!.scrollTop).toBe(40);

    tableScroll!.scrollLeft = 400;
    const edgeWheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 30 });
    tableScroll!.dispatchEvent(edgeWheel);
    expect(edgeWheel.defaultPrevented).toBe(true);
    expect(tableScroll!.scrollLeft).toBe(400);
    expect(feed!.scrollTop).toBe(70);
  });

  it('shows the thinking status row while an answer has not started', () => {
    render(ChatFeed, {
      messages: [
        { type: 'user', text: 'prompt', timestamp: Date.now() },
        {
          type: 'assistant',
          text: '',
          timestamp: Date.now(),
          thinkingStartedAt: Date.now() - 5000,
        },
      ],
      isLoading: true,
    });

    expect(screen.getByRole('status').textContent).toContain('စဉ်းစားနေပါတယ်… 5s');
  });

  it('opens a streaming thought summary and collapses it when answer text appears', async () => {
    const props = {
      messages: [
        {
          type: 'assistant' as const,
          text: '',
          thinkingStartedAt: Date.now() - 5000,
          thinkingSummary: 'Let me think **carefully**.',
        },
      ],
      isLoading: true,
    };
    const { container, rerender } = render(ChatFeed, props);
    const details = container.querySelector<HTMLDetailsElement>('details.thinking-details');

    expect(details?.open).toBe(true);
    expect(container.querySelector('.thinking-content strong')?.textContent).toBe('carefully');

    await rerender({
      ...props,
      messages: [{ ...props.messages[0], text: 'The answer is 323.', thinkingDurationMs: 5000 }],
    });

    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toContain('စဉ်းစားချိန် 5s');
    expect(container.querySelector('.assistant-msg')?.textContent).toContain('The answer is 323.');
  });

  it('does not create an expandable summary when there are no thought parts', () => {
    const { container } = render(ChatFeed, {
      messages: [{ type: 'assistant', text: '', thinkingStartedAt: Date.now() }],
      isLoading: true,
    });

    expect(container.querySelector('details.thinking-details')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('စဉ်းစားနေပါတယ်');
  });
});
