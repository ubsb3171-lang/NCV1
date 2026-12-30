import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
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

  it('hides message actions for every message while a response is loading', () => {
    const { container } = render(ChatFeed, {
      messages: [
        { type: 'user', text: 'prompt', timestamp: Date.now() },
        { type: 'assistant', text: 'partial answer', timestamp: Date.now() },
      ],
      isLoading: true,
    });

    expect(container.querySelector('.msg-actions')).toBeNull();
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
