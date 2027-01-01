import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import ChatContent from '../ChatContent.svelte';
import { chatState } from '$lib/features/chat/stores/chatStore.svelte';

describe('ChatContent interaction behavior', () => {
  let previousMessages = chatState.messages;
  let previousLoading = chatState.isLoading;

  beforeEach(() => {
    previousMessages = chatState.messages;
    previousLoading = chatState.isLoading;
    chatState.messages = [
      { type: 'user', text: 'Question' },
      { type: 'assistant', text: '[Reference](https://example.com)' },
    ];
    chatState.isLoading = true;
  });

  afterEach(() => {
    cleanup();
    chatState.messages = previousMessages;
    chatState.isLoading = previousLoading;
  });

  it('keeps textarea wheel scrolling isolated from the conversation at its boundary', () => {
    const { container } = render(ChatContent);
    const feed = container.querySelector<HTMLElement>('.terminal-feed');
    const composer = container.querySelector<HTMLElement>('.composer');
    const textarea = container.querySelector<HTMLTextAreaElement>(
      '.composer-controls > textarea:not(.compact-mirror)',
    );
    expect(feed).not.toBeNull();
    expect(composer).not.toBeNull();
    expect(textarea).not.toBeNull();

    Object.defineProperty(feed!, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(feed!, 'scrollHeight', { configurable: true, value: 500 });
    feed!.scrollTop = 50;

    const composerWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 30,
    });
    composer!.dispatchEvent(composerWheel);
    expect(composerWheel.defaultPrevented).toBe(true);
    expect(feed!.scrollTop).toBe(80);

    Object.defineProperty(textarea!, 'clientHeight', { configurable: true, value: 100 });
    Object.defineProperty(textarea!, 'scrollHeight', { configurable: true, value: 200 });
    textarea!.scrollTop = 50;
    const textareaWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 20,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    });
    textarea!.dispatchEvent(textareaWheel);
    expect(textareaWheel.defaultPrevented).toBe(true);
    expect(textarea!.scrollTop).toBe(70);
    expect(feed!.scrollTop).toBe(80);

    textarea!.scrollTop = 100;
    const textareaEdgeWheel = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    });
    textarea!.dispatchEvent(textareaEdgeWheel);
    expect(textareaEdgeWheel.defaultPrevented).toBe(true);
    expect(textarea!.scrollTop).toBe(100);
    expect(feed!.scrollTop).toBe(80);
  });

  it('does not steal focus when the user moved to a message link during generation', async () => {
    const { container } = render(ChatContent);
    await tick();
    const link = container.querySelector<HTMLAnchorElement>('.terminal-feed a[href]');
    expect(link).not.toBeNull();
    link!.focus();

    chatState.isLoading = false;
    await tick();

    expect(document.activeElement).toBe(link);
  });
});
