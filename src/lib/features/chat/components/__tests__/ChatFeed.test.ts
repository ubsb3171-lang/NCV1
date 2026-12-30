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
        { type: 'assistant', text: '', timestamp: Date.now(), thinkingStartedAt: Date.now() },
      ],
      isLoading: true,
    });

    expect(screen.getByRole('status').textContent).toContain('စဉ်းစားနေပါတယ်… 5s');
  });
});
