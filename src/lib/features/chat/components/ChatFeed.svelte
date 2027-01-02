<!-- src/lib/features/chat/components/ChatFeed.svelte -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { ChatMessage } from '$lib/types';
  import MarkdownRenderer from './MarkdownRenderer.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
  import { getCombinedUserText } from '$lib/features/chat/messageContent';
  import { convertZawgyiLines } from '$lib/features/chat/zawgyi';
  import { prepareChatTtsText, readAloud } from '$lib/features/chat/services/readAloud.svelte';

  let {
    messages,
    isLoading,
    scrollRequest = 0,
    editingMessageIndex = null,
    onOpenPaste = () => {},
    onEdit = () => {},
    onCancelEdit = () => {},
    onSelectVersion = () => {},
  }: {
    messages: ChatMessage[];
    isLoading: boolean;
    scrollRequest?: number;
    editingMessageIndex?: number | null;
    onOpenPaste?: (text: string) => void;
    onEdit?: (index: number, message: ChatMessage) => void;
    onCancelEdit?: () => void;
    onSelectVersion?: (userIndex: number, versionIndex: number) => void;
  } = $props();

  let feedEl = $state<HTMLDivElement | null>(null);
  let userScrolledUp = $state(false);
  let ignoreProgrammaticScroll = false;
  let programmaticScrollUntil = 0;
  let userScrollIntent = false;
  let gesturePointerStart: { pointerId: number; x: number; y: number } | null = null;
  // index of message whose copy button was just pressed (for ✓ flash)
  let copiedIdx = $state<number | null>(null);
  let lastScrollRequest = 0;
  let thinkingClock = $state(Date.now());
  let editTextarea = $state<HTMLTextAreaElement | null>(null);
  let editActions = $state<HTMLDivElement | null>(null);
  let editTooltip = $state<HTMLSpanElement | null>(null);
  let editText = $state('');
  let editHeight = $state(48);
  let editScrollable = $state(false);
  let editTooltipAbove = $state(false);
  let editConversion = $state<{
    originalText: string;
    convertedText: string;
    start: number;
  } | null>(null);

  $effect(() => {
    if (!isLoading) return;
    const interval = window.setInterval(() => {
      thinkingClock = Date.now();
    }, 1000);
    return () => window.clearInterval(interval);
  });

  $effect(() => {
    const element = feedEl;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (feedEl && !userScrolledUp) {
        ignoreProgrammaticScroll = true;
        feedEl.scrollTop = feedEl.scrollHeight;
      }
    });
    void messages;
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  });

  function handleScroll() {
    const programmatic = ignoreProgrammaticScroll || performance.now() < programmaticScrollUntil;
    if (programmatic && !userScrollIntent) {
      ignoreProgrammaticScroll = false;
      return;
    }
    ignoreProgrammaticScroll = false;
    userScrollIntent = false;
    updateScrollStateFromUser();
  }

  function handlePointerDown(event: PointerEvent) {
    const element = feedEl;
    if (!element) return;
    const rect = element.getBoundingClientRect();
    if (event.pointerType === 'mouse' && rect.right - event.clientX < 12) {
      userScrollIntent = true;
      return;
    }
    if (
      event.pointerType === 'touch' ||
      event.pointerType === 'pen' ||
      event.pointerType === 'gesture' ||
      event.pointerType === 'gesture-grab'
    ) {
      gesturePointerStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    }
  }

  function handlePointerMove(event: PointerEvent) {
    const start = gesturePointerStart;
    if (
      !start ||
      start.pointerId !== event.pointerId ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) < 3
    ) {
      return;
    }
    userScrollIntent = true;
  }

  function clearGesturePointer(event: PointerEvent) {
    if (gesturePointerStart?.pointerId === event.pointerId) gesturePointerStart = null;
  }

  function updateScrollStateFromUser(element = feedEl) {
    if (!element) return;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
    userScrolledUp = !atBottom;
  }

  function normalizedWheelDelta(value: number, event: WheelEvent, size: number) {
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return value * 20;
    if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return value * Math.max(size, 1);
    return value;
  }

  function handleFeedKeydown(event: KeyboardEvent) {
    const element = feedEl;
    if (
      !element ||
      event.target !== element ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      element.scrollHeight <= element.clientHeight
    ) {
      return;
    }

    const pageStep = Math.max(40, Math.round(element.clientHeight * 0.9));
    let nextTop: number;
    switch (event.key) {
      case 'ArrowUp':
        nextTop = element.scrollTop - 40;
        break;
      case 'ArrowDown':
        nextTop = element.scrollTop + 40;
        break;
      case 'PageUp':
        nextTop = element.scrollTop - pageStep;
        break;
      case 'PageDown':
        nextTop = element.scrollTop + pageStep;
        break;
      case 'Home':
        nextTop = 0;
        break;
      case 'End':
        nextTop = element.scrollHeight;
        break;
      default:
        return;
    }

    event.preventDefault();
    element.scrollTop = Math.max(0, Math.min(nextTop, element.scrollHeight));
    updateScrollStateFromUser(element);
  }

  function scrollNestedContent(event: WheelEvent): boolean {
    const target = event.target;
    if (!(target instanceof Element)) return false;
    const nestedScroll = target.closest<HTMLElement>(
      '.sent-paste-list, .table-scroll, .math-display, .math-inline, pre',
    );
    if (!nestedScroll || nestedScroll.scrollWidth <= nestedScroll.clientWidth) return false;

    const delta = normalizedWheelDelta(event.deltaX, event, nestedScroll.clientWidth);
    if (!delta) return false;
    const nextLeft = Math.max(
      0,
      Math.min(
        nestedScroll.scrollLeft + delta,
        nestedScroll.scrollWidth - nestedScroll.clientWidth,
      ),
    );
    if (nextLeft === nestedScroll.scrollLeft) return false;

    nestedScroll.scrollLeft = nextLeft;
    return true;
  }

  function handleWheel(e: WheelEvent) {
    if (!feedEl) return;
    const target = e.target;
    if (target instanceof Element) {
      const textarea = target.closest<HTMLTextAreaElement>('.inline-edit-textarea');
      if (textarea && textarea.scrollHeight > textarea.clientHeight) {
        const delta = normalizedWheelDelta(e.deltaY, e, textarea.clientHeight);
        const maxScroll = textarea.scrollHeight - textarea.clientHeight;
        const nextTop = Math.max(0, Math.min(textarea.scrollTop + delta, maxScroll));
        if (nextTop !== textarea.scrollTop) {
          e.preventDefault();
          e.stopPropagation();
          textarea.scrollTop = nextTop;
          return;
        }
      }
    }
    const nestedScrolled = scrollNestedContent(e);
    const delta = normalizedWheelDelta(e.deltaY, e, feedEl.clientHeight);
    if (!nestedScrolled && !delta) return;
    e.preventDefault();
    e.stopPropagation();
    if (delta) {
      feedEl.scrollTop += delta;
      updateScrollStateFromUser();
    }
  }

  function scrollToBottom() {
    if (!feedEl) return;
    ignoreProgrammaticScroll = true;
    programmaticScrollUntil = performance.now() + 700;
    feedEl.scrollTo({ top: feedEl.scrollHeight, behavior: 'smooth' });
    userScrolledUp = false;
  }

  function updateEditTextareaHeight() {
    const textarea = editTextarea;
    if (!textarea) return;
    textarea.style.height = 'auto';
    const height = Math.min(Math.max(textarea.scrollHeight, 48), 240);
    editHeight = height;
    editScrollable = textarea.scrollHeight > height;
    textarea.style.height = `${height}px`;
  }

  function updateEditTooltipPlacement() {
    const actions = editActions;
    const tooltip = editTooltip;
    const feed = feedEl;
    if (!actions || !tooltip || !feed) return;

    const actionsRect = actions.getBoundingClientRect();
    const feedRect = feed.getBoundingClientRect();
    editTooltipAbove = feedRect.bottom - actionsRect.bottom < tooltip.offsetHeight + 8;
  }

  function startEditing(index: number, message: ChatMessage) {
    if (isLoading || message.type !== 'user') return;
    readAloud.stop();
    editText = message.text;
    editConversion = null;
    onEdit(index, message);
    void tick().then(() => {
      updateEditTextareaHeight();
      updateEditTooltipPlacement();
      editTextarea?.focus();
      const end = editTextarea?.value.length ?? 0;
      editTextarea?.setSelectionRange(end, end);
    });
  }

  function cancelEditing() {
    editConversion = null;
    onCancelEdit();
  }

  function handleEditInput(value: string) {
    editText = value;
    editConversion = null;
    void tick().then(updateEditTextareaHeight);
  }

  function handleEditPaste(event: ClipboardEvent) {
    const originalText = event.clipboardData?.getData('text/plain') ?? '';
    if (!originalText) return;

    event.preventDefault();
    const conversion = convertZawgyiLines(originalText);
    const textarea = editTextarea;
    const start = textarea?.selectionStart ?? editText.length;
    const end = textarea?.selectionEnd ?? start;
    editText = `${editText.slice(0, start)}${conversion.text}${editText.slice(end)}`;
    editConversion = conversion.changed
      ? { originalText, convertedText: conversion.text, start }
      : null;
    void tick().then(() => {
      updateEditTextareaHeight();
      const caret = start + conversion.text.length;
      editTextarea?.focus();
      editTextarea?.setSelectionRange(caret, caret);
    });
  }

  function restoreEditOriginalText() {
    const notice = editConversion;
    if (!notice) return;
    const end = notice.start + notice.convertedText.length;
    if (editText.slice(notice.start, end) === notice.convertedText) {
      editText = `${editText.slice(0, notice.start)}${notice.originalText}${editText.slice(end)}`;
      void tick().then(updateEditTextareaHeight);
    }
    editConversion = null;
  }

  function handleEditKeydown(event: KeyboardEvent, index: number, message: ChatMessage) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelEditing();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) {
      return;
    }
    event.preventDefault();
    if (message.type !== 'user' || isEditSaveDisabled(message)) return;
    void saveEdit(index, message);
  }

  function isEditSaveDisabled(message: ChatMessage) {
    return (
      isLoading ||
      editText === message.text ||
      (!editText.trim() && !(message.pastes ?? []).some((paste) => paste.trim()))
    );
  }

  async function saveEdit(index: number, message: ChatMessage) {
    if (message.type !== 'user' || isEditSaveDisabled(message)) return;
    readAloud.stop();
    const originalPastes = [...(message.pastes ?? [])];
    const newText = editText;
    cancelEditing();
    await chatState.editUserMessage(index, newText, originalPastes);
    scrollToBottom();
  }

  $effect(() => {
    void messages;
    const request = scrollRequest;
    const forceScroll = request !== lastScrollRequest;
    lastScrollRequest = request;
    if (forceScroll) userScrolledUp = false;
    if (feedEl && (forceScroll || !userScrolledUp)) {
      requestAnimationFrame(() => {
        if (feedEl && (forceScroll || !userScrolledUp)) {
          ignoreProgrammaticScroll = true;
          feedEl.scrollTop = feedEl.scrollHeight;
        }
      });
    }
  });

  function isLastStreamingMessage(index: number, msg: ChatMessage): boolean {
    return chatState.isStreaming && msg.type === 'assistant' && index === messages.length - 1;
  }

  function isLatestAssistant(index: number): boolean {
    for (let currentIndex = messages.length - 1; currentIndex >= 0; currentIndex--) {
      if (messages[currentIndex].type === 'assistant') return currentIndex === index;
    }
    return false;
  }

  function isLatestUser(index: number): boolean {
    for (let currentIndex = messages.length - 1; currentIndex >= 0; currentIndex--) {
      if (messages[currentIndex].type === 'user') return currentIndex === index;
    }
    return false;
  }

  function getSelectedTurnVersion(message: ChatMessage): number {
    const versionCount = message.turnVersions?.length ?? 0;
    return Math.max(0, Math.min(message.selectedTurnVersion ?? versionCount - 1, versionCount - 1));
  }

  function getTimeLabel(timestamp?: number): string {
    if (timestamp === undefined) return '';
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(
      timestamp,
    );
  }

  function getThinkingSeconds(message: ChatMessage): number {
    if (message.thinkingDurationMs !== undefined) {
      return Math.floor(message.thinkingDurationMs / 1000);
    }
    if (message.thinkingStartedAt === undefined) return 0;
    return Math.floor(Math.max(0, thinkingClock - message.thinkingStartedAt) / 1000);
  }

  async function copyText(text: string, idx: number) {
    try {
      await navigator.clipboard.writeText(text);
      copiedIdx = idx;
      setTimeout(() => {
        copiedIdx = null;
      }, 1500);
    } catch {
      /* clipboard may not be available */
    }
  }

  function getAssistantCopyText(message: ChatMessage): string {
    if (message.status !== 'error') return message.text;
    return [message.text, message.notice, message.errorDetails]
      .filter((part) => part?.trim())
      .join('\n\n');
  }

  function handleReadAloud(index: number, markdown: string) {
    if (readAloud.messageIndex === index && readAloud.status !== 'idle') {
      readAloud.stop();
      return;
    }
    void readAloud.play(index, markdown);
  }

  function handleRetry() {
    readAloud.stop();
    void chatState.retryLastAnswer();
  }

  function handleVersionSelect(index: number, versionIndex: number) {
    readAloud.stop();
    onSelectVersion(index, versionIndex);
  }
</script>

<!-- Wrapper needed for scroll-to-bottom button positioning -->
<div class="feed-wrap">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="terminal-feed"
    bind:this={feedEl}
    onscroll={handleScroll}
    onwheel={handleWheel}
    onkeydown={handleFeedKeydown}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={clearGesturePointer}
    onpointercancel={clearGesturePointer}
    role="log"
    aria-live="polite"
    aria-label="Conversation messages"
    tabindex="0"
  >
    {#each messages as msg, i}
      {#if msg.type === 'system'}
        <p class="system-msg">{msg.text}</p>
      {:else if msg.type === 'assistant'}
        {@const preparedTtsText = prepareChatTtsText(msg.text)}
        {@const readAloudActive = readAloud.messageIndex === i && readAloud.status !== 'idle'}
        {@const readAloudLoading = readAloudActive && readAloud.status === 'loading'}
        {@const readAloudDisabled =
          isLoading || msg.status === 'error' || !preparedTtsText.trim() || uiState.isVoiceCallOpen}
        {@const readAloudLabel = uiState.isVoiceCallOpen
          ? 'Unavailable during a phone call'
          : readAloudActive
            ? 'Stop reading'
            : 'Read aloud'}
        <div class="msg-block">
          <div class="assistant-msg" dir="auto">
            <span class="sr-only">Assistant response</span>
            {#if msg.thinkingSummary}
              <details
                class="thinking-details"
                open={isLoading && !msg.text}
                aria-label="Thinking summary"
              >
                <summary class="thinking-summary gesture-hoverable" aria-live="polite">
                  {#if isLoading && !msg.text}
                    <span class="thinking-pulse" aria-hidden="true"></span>
                    စဉ်းစားနေပါတယ်… {getThinkingSeconds(msg)}s
                  {:else}
                    <svg
                      class="thinking-chevron"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      aria-hidden="true"
                    >
                      <path d="m5 3 5 5-5 5" />
                    </svg>
                    စဉ်းစားချိန် {getThinkingSeconds(msg)}s
                  {/if}
                </summary>
                <div class="thinking-content">
                  <MarkdownRenderer
                    content={msg.thinkingSummary}
                    isStreaming={isLoading && !msg.text}
                  />
                </div>
              </details>
            {:else if isLoading && !msg.text}
              <div class="thinking-status" role="status">
                <span class="thinking-pulse" aria-hidden="true"></span>
                <span>စဉ်းစားနေပါတယ်… {getThinkingSeconds(msg)}s</span>
              </div>
            {:else}
              {#if msg.thinkingStartedAt !== undefined}
                <div class="thinking-status" role="status">
                  <span>စဉ်းစားချိန် {getThinkingSeconds(msg)}s</span>
                </div>
              {/if}
            {/if}
            <MarkdownRenderer content={msg.text} isStreaming={isLastStreamingMessage(i, msg)} />
            {#if msg.notice}
              <p class="response-notice">{msg.notice}</p>
            {/if}
            {#if msg.requiresSettings}
              <button
                class="settings-action"
                type="button"
                onclick={() => {
                  if (!uiState.isSettingsOpen) uiState.toggleSettings();
                }}>Settings ဖွင့်မည်</button
              >
            {/if}
            {#if msg.errorDetails}
              <details class="error-details">
                <summary>အသေးစိတ်</summary>
                <pre>{msg.errorDetails}</pre>
              </details>
            {/if}
            {#if readAloud.messageIndex === i && readAloud.notice}
              <p class="read-aloud-notice" role="status">
                {readAloud.notice === 'desktop-only'
                  ? 'Read aloud works in the desktop app only.'
                  : "Couldn't read this aloud."}
              </p>
            {/if}
          </div>
          <div class="msg-actions assistant-actions" class:loading={isLoading}>
            <button
              class="action-btn icon-action gesture-hoverable"
              class:copied={copiedIdx === i}
              disabled={isLoading}
              onclick={() => copyText(getAssistantCopyText(msg), i)}
              title={copiedIdx === i ? 'Copied response' : 'Copy response'}
              aria-label={copiedIdx === i ? 'Copied response' : 'Copy response'}
            >
              {#if copiedIdx === i}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
                  ><polyline points="20 6 9 17 4 12" /></svg
                >
              {:else}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                  ><rect x="9" y="9" width="13" height="13" rx="2" /><path
                    d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"
                  /></svg
                >
              {/if}
            </button>
            <span
              class="action-tooltip-wrapper"
              title={uiState.isVoiceCallOpen ? 'Unavailable during a phone call' : readAloudLabel}
            >
              <button
                class="action-btn ghost icon-action read-aloud-action gesture-hoverable"
                class:loading={readAloudLoading}
                type="button"
                disabled={readAloudDisabled}
                onclick={() => handleReadAloud(i, msg.text)}
                title={uiState.isVoiceCallOpen ? 'Unavailable during a phone call' : readAloudLabel}
                aria-label={uiState.isVoiceCallOpen
                  ? 'Unavailable during a phone call'
                  : readAloudLabel}
              >
                {#if readAloudLoading}
                  <svg
                    class="read-aloud-loading-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    aria-hidden="true"
                    ><path d="M4 10v4h4l5 4V6l-5 4H4z" /><path
                      d="M16 9a5 5 0 010 6m2-9a9 9 0 010 12"
                    /></svg
                  >
                {:else if readAloudActive}
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
                    ><rect x="6" y="6" width="12" height="12" rx="1" /></svg
                  >
                {:else}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                    ><path d="M4 10v4h4l5 4V6l-5 4H4z" /><path
                      d="M16 9a5 5 0 010 6m2-9a9 9 0 010 12"
                    /></svg
                  >
                {/if}
              </button>
            </span>
            <button
              class="action-btn ghost icon-action gesture-hoverable"
              disabled={isLoading || !isLatestAssistant(i)}
              onclick={handleRetry}
              title="Retry"
              aria-label="Retry"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                ><path d="M1 4v6h6M23 20v-6h-6" /><path
                  d="M20.49 9A9 9 0 005.64 5.64L1 10M23 14l-4.64 4.36A9 9 0 013.51 15"
                /></svg
              >
            </button>
            {#if msg.timestamp !== undefined}
              <time
                class="message-time timestamp-on-hover"
                datetime={new Date(msg.timestamp).toISOString()}
              >
                {getTimeLabel(msg.timestamp)}
              </time>
            {/if}
          </div>
        </div>
      {:else}
        <div class="msg-block user-block">
          {#if msg.pastes?.length}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div class="sent-paste-list" role="region" aria-label="Pasted text" tabindex="0">
              {#each msg.pastes as paste, pasteIndex}
                <button
                  class="sent-paste-chip"
                  type="button"
                  aria-label="Open pasted text {pasteIndex + 1}"
                  onclick={() => onOpenPaste(paste)}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                    <path d="M7 3h7l5 5v13H7z" />
                    <path d="M14 3v6h5M9 14h8M9 17h8" />
                  </svg>
                  <span class="sent-paste-type">TXT</span>
                  <span class="sent-paste-name">Pasted text</span>
                </button>
              {/each}
            </div>
          {/if}
          {#if editingMessageIndex === i}
            <div class="inline-edit-container">
              <div class="inline-edit-bubble">
                <textarea
                  bind:this={editTextarea}
                  class="inline-edit-textarea"
                  class:scrollable={editScrollable}
                  aria-label="Edit message"
                  rows="1"
                  value={editText}
                  style="height: {editHeight}px"
                  oninput={(event) => handleEditInput(event.currentTarget.value)}
                  onpaste={handleEditPaste}
                  onkeydown={(event) => handleEditKeydown(event, i, msg)}
                  onwheel={handleWheel}
                  spellcheck="false"></textarea>
              </div>
              {#if editConversion}
                <div class="inline-edit-conversion-notice" role="status">
                  <span>Zawgyi စာကို Unicode ပြောင်းထားပါတယ် ·</span>
                  <button class="gesture-hoverable" type="button" onclick={restoreEditOriginalText}
                    >မူရင်းပြန်ထား</button
                  >
                </div>
              {/if}
              <div bind:this={editActions} class="inline-edit-actions">
                <span class="inline-edit-info">
                  <button
                    class="inline-edit-info-button gesture-hoverable"
                    type="button"
                    aria-label="Later messages will be removed."
                    onmouseenter={updateEditTooltipPlacement}
                    onfocus={updateEditTooltipPlacement}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 11v5m0-8h.01" />
                    </svg>
                  </button>
                  <span
                    bind:this={editTooltip}
                    class="inline-edit-tooltip"
                    class:above={editTooltipAbove}
                    role="tooltip"
                  >
                    Later messages will be removed.
                  </span>
                </span>
                <button
                  class="inline-edit-cancel gesture-hoverable"
                  type="button"
                  onclick={cancelEditing}>Cancel</button
                >
                <button
                  class="inline-edit-save gesture-hoverable"
                  class:active={!isEditSaveDisabled(msg)}
                  type="button"
                  disabled={isEditSaveDisabled(msg)}
                  onclick={() => void saveEdit(i, msg)}>Save</button
                >
              </div>
            </div>
          {:else if msg.text.trim()}
            <div class="user-msg" dir="auto">
              <span class="sr-only">Your message</span>
              <span class="user-text"><span class="user-text-content">{msg.text}</span></span>
            </div>
          {/if}
          {#if editingMessageIndex !== i}
            <div class="msg-actions user-actions" class:loading={isLoading} aria-hidden={isLoading}>
              {#if msg.timestamp !== undefined}
                <time class="message-time" datetime={new Date(msg.timestamp).toISOString()}>
                  {getTimeLabel(msg.timestamp)}
                </time>
              {/if}
              <button
                class="action-btn icon-action gesture-hoverable"
                class:copied={copiedIdx === i}
                disabled={isLoading}
                onclick={() => copyText(getCombinedUserText(msg), i)}
                title={copiedIdx === i ? 'Copied message' : 'Copy message'}
                aria-label={copiedIdx === i ? 'Copied message' : 'Copy message'}
              >
                {#if copiedIdx === i}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
                    ><polyline points="20 6 9 17 4 12" /></svg
                  >
                {:else}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                    ><rect x="9" y="9" width="13" height="13" rx="2" /><path
                      d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"
                    /></svg
                  >
                {/if}
              </button>
              <button
                class="action-btn ghost icon-action gesture-hoverable"
                disabled={isLoading}
                onclick={() => startEditing(i, msg)}
                title="Edit"
                aria-label="Edit"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="m3 21 3.75-1 13.2-13.2a2.12 2.12 0 0 0-3-3L3.75 17 3 21Z" />
                </svg>
              </button>
              {#if isLatestUser(i)}
                {#if msg.turnVersions && msg.turnVersions.length > 1}
                  {@const selectedVersion = getSelectedTurnVersion(msg)}
                  <div class="version-nav" aria-label="Message versions">
                    <button
                      class="action-btn ghost icon-action version-nav-btn gesture-hoverable"
                      type="button"
                      disabled={isLoading || selectedVersion === 0}
                      onclick={() => handleVersionSelect(i, selectedVersion - 1)}
                      title="Previous version"
                      aria-label="Previous version"
                    >
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"
                        ><path d="m10 3-5 5 5 5" /></svg
                      >
                    </button>
                    <span class="version-count" aria-live="polite">
                      {selectedVersion + 1}/{msg.turnVersions.length}
                    </span>
                    <button
                      class="action-btn ghost icon-action version-nav-btn gesture-hoverable"
                      type="button"
                      disabled={isLoading || selectedVersion === msg.turnVersions.length - 1}
                      onclick={() => handleVersionSelect(i, selectedVersion + 1)}
                      title="Next version"
                      aria-label="Next version"
                    >
                      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"
                        ><path d="m6 3 5 5-5 5" /></svg
                      >
                    </button>
                  </div>
                {/if}
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    {/each}

    {#if isLoading && !chatState.isStreaming}
      <p class="system-msg typing-indicator">
        <span></span><span></span><span></span>
      </p>
    {/if}
  </div>

  <!-- Scroll-to-bottom button — only visible when user has scrolled up -->
  {#if userScrolledUp}
    <button
      class="scroll-to-bottom gesture-hoverable"
      onclick={scrollToBottom}
      title="Scroll to bottom"
      aria-label="Scroll to bottom"
      type="button"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        aria-hidden="true"
      >
        <polyline points="6 9 12 15 18 9" />
      </svg>
    </button>
  {/if}
</div>

<style>
  /* ── Feed wrapper (positions the scroll-to-bottom button) ──── */
  .feed-wrap {
    flex: 1;
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0; /* crucial: lets flex child shrink below content size */
    /* do NOT set overflow:hidden here — it clips scroll events on some WebViews */
  }

  /* ── Scrollable feed ──────────────────────────────────────── */
  .terminal-feed {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    background: transparent;
    padding: 15px;
    font-size: 0.8rem;
    letter-spacing: 0.5px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    /* scroll-behavior omitted: programmatic auto-scroll should be instant;
       smooth scroll is applied per-call in scrollToBottom() only */
    user-select: text;
    -webkit-user-select: text;
    /* pan-y = browser owns vertical scroll; drag action must NOT intercept */
    touch-action: pan-y;
    overscroll-behavior-y: contain;
    /* ensure wheel events reach this element, not an ancestor */
    pointer-events: auto;
    /* GPU layer — prevents compositor from rerouting scroll to parent */
    will-change: scroll-position;
  }

  .terminal-feed:focus-visible {
    outline: 1px solid rgba(0, 243, 255, 0.45);
    outline-offset: -2px;
  }

  /* Thin neon scrollbar */
  .terminal-feed::-webkit-scrollbar {
    width: var(--chat-scrollbar-size, 4px);
  }
  .terminal-feed::-webkit-scrollbar-track {
    background: transparent;
  }
  .terminal-feed::-webkit-scrollbar-thumb {
    background: rgba(0, 243, 255, 0.2);
    border-radius: 2px;
  }
  :global(html:not([data-pointer-source='gesture'])) .terminal-feed::-webkit-scrollbar-thumb:hover {
    background: rgba(0, 243, 255, 0.4);
  }

  /* ── Scroll-to-bottom button ───────────────────────────────── */
  .scroll-to-bottom {
    position: absolute;
    bottom: 10px;
    right: 14px;
    z-index: 10;

    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;

    background: rgba(0, 10, 18, 0.82);
    border: 1px solid rgba(0, 243, 255, 0.45);
    border-radius: 50%;
    color: #00f3ff;
    cursor: pointer;
    padding: 0;

    box-shadow:
      0 0 8px rgba(0, 243, 255, 0.25),
      inset 0 0 6px rgba(0, 243, 255, 0.07);

    /* slide-in from below */
    animation: stb-appear 0.18s ease both;
    transition:
      background 0.15s,
      box-shadow 0.15s,
      border-color 0.15s,
      transform 0.12s;
  }
  .scroll-to-bottom svg {
    width: 15px;
    height: 15px;
    /* bounce arrow hint */
    animation: stb-bounce 1.6s ease-in-out infinite;
  }
  :global(html:not([data-pointer-source='gesture'])) .scroll-to-bottom:hover,
  .scroll-to-bottom:global([data-gesture-hover]) {
    background: rgba(0, 243, 255, 0.12);
    border-color: #00f3ff;
    box-shadow:
      0 0 14px rgba(0, 243, 255, 0.5),
      inset 0 0 8px rgba(0, 243, 255, 0.1);
    transform: translateY(-1px);
  }
  .scroll-to-bottom:active {
    transform: translateY(1px);
  }

  @keyframes stb-appear {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
  @keyframes stb-bounce {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(2px);
    }
  }

  /* ── Message block (bubble + action bar) ─────────────────── */
  .msg-block {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .user-block {
    align-items: flex-end;
  }

  /* ── Bubbles ──────────────────────────────────────────────── */
  .system-msg {
    color: #ffaa00;
    margin: 0;
    text-shadow: 0 0 5px rgba(255, 170, 0, 0.4);
    font-size: 0.75rem;
  }

  .assistant-msg {
    color: #e6f4f8;
    font-family: var(--font-ui);
    line-height: 1.7;
    letter-spacing: 0;
    border-inline-start: 2px solid rgba(0, 243, 255, 0.3);
    padding-block: 6px;
    padding-inline: 10px;
    background: linear-gradient(90deg, rgba(0, 243, 255, 0.05) 0%, transparent 100%);
    border-radius: 0 4px 4px 0;
  }

  .terminal-feed .assistant-msg,
  .terminal-feed .assistant-msg :not(button, button *, [role='button'], [role='button'] *),
  .terminal-feed .user-msg,
  .terminal-feed .user-msg * {
    user-select: text;
    -webkit-user-select: text;
  }
  .response-notice {
    margin: 6px 0 0;
    user-select: text;
    -webkit-user-select: text;
  }
  :global(html[data-pointer-source='mouse']) .response-notice,
  :global(html[data-pointer-source='mouse']) .error-details pre {
    cursor: text !important;
  }

  .thinking-status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: rgba(230, 244, 248, 0.72);
    font-size: 0.75rem;
  }

  .thinking-details {
    margin: 0 0 6px;
    color: rgba(230, 244, 248, 0.72);
    font-size: 0.75rem;
  }

  .thinking-summary {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    list-style: none;
    cursor: pointer;
  }

  .thinking-summary::-webkit-details-marker {
    display: none;
  }

  .thinking-chevron {
    width: 12px;
    height: 12px;
    color: #00f3ff;
    transition: transform 0.15s ease;
  }

  .thinking-details[open] .thinking-chevron {
    transform: rotate(90deg);
  }

  .thinking-content {
    font-family: var(--font-ui);
    line-height: 1.7;
    letter-spacing: 0;
    margin-block: 6px 0;
    margin-inline-start: 14px;
    padding-inline-start: 9px;
    border-inline-start: 1px solid rgba(0, 243, 255, 0.22);
  }

  .thinking-pulse {
    width: 6px;
    height: 6px;
    flex: 0 0 6px;
    border-radius: 50%;
    background: #00f3ff;
    box-shadow: 0 0 7px rgba(0, 243, 255, 0.42);
    animation: thinking-pulse 1.6s ease-in-out infinite;
  }

  @keyframes thinking-pulse {
    50% {
      opacity: 0.45;
      transform: scale(0.8);
    }
  }

  .settings-action {
    display: block;
    margin-top: 6px;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .error-details {
    margin-top: 6px;
    color: rgba(0, 243, 255, 0.65);
  }

  .error-details summary {
    cursor: pointer;
  }

  .error-details pre {
    margin: 4px 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
    user-select: text;
    -webkit-user-select: text;
  }

  .user-msg {
    align-self: flex-end;
    max-width: 85%;
    color: #a0c0d0;
    font-family: var(--font-ui);
    line-height: 1.8;
    letter-spacing: 0;
    text-align: left;
    border-inline-end: 2px solid rgba(160, 192, 208, 0.3);
    padding-block: 6px;
    padding-inline: 10px;
    border-radius: 4px 0 0 4px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .user-text {
    display: block;
    text-align: left;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .inline-edit-container {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
    width: min(85%, 640px);
  }
  .inline-edit-bubble {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border: 1px solid rgba(0, 243, 255, 0.3);
    border-radius: 12px;
    background: rgba(0, 18, 27, 0.76);
  }
  .inline-edit-textarea {
    display: block;
    width: 100%;
    min-height: 48px;
    max-height: 240px;
    box-sizing: border-box;
    padding: 0;
    border: 0;
    outline: none;
    resize: none;
    overflow-y: hidden;
    background: transparent;
    color: #c8eeff;
    caret-color: #00f3ff;
    font: inherit;
    line-height: 1.8;
    letter-spacing: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
    -webkit-user-select: text;
    touch-action: pan-y;
    overscroll-behavior-y: contain;
  }
  .inline-edit-textarea.scrollable {
    overflow-y: auto;
  }
  .inline-edit-conversion-notice {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    justify-content: flex-end;
    color: rgba(0, 243, 255, 0.62);
    font-size: 0.68rem;
  }
  .inline-edit-conversion-notice button {
    padding: 0;
    border: 0;
    background: transparent;
    color: #00f3ff;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .inline-edit-conversion-notice button:hover,
  .inline-edit-conversion-notice button:focus-visible,
  .inline-edit-conversion-notice button:global([data-gesture-hover]) {
    filter: drop-shadow(0 0 4px rgba(0, 243, 255, 0.55));
    outline: none;
  }
  .inline-edit-actions {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    width: 100%;
    min-height: 32px;
    box-sizing: border-box;
  }
  .inline-edit-info {
    display: inline-flex;
  }
  .inline-edit-info-button,
  .inline-edit-cancel,
  .inline-edit-save {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 32px;
    min-height: 32px;
    box-sizing: border-box;
    padding: 4px 10px;
    border: 1px solid transparent;
    border-radius: 7px;
    background: transparent;
    color: rgba(200, 238, 255, 0.78);
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
    transition:
      color 0.15s,
      background 0.15s,
      border-color 0.15s,
      box-shadow 0.15s;
  }
  .inline-edit-info-button {
    width: 32px;
    padding: 6px;
    border: 0;
    border-radius: 50%;
  }
  .inline-edit-info-button svg {
    width: 18px;
    height: 18px;
  }
  .inline-edit-tooltip {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    z-index: 20;
    width: max-content;
    max-width: min(240px, 100%);
    padding: 8px 10px;
    border: 1px solid rgba(0, 243, 255, 0.3);
    border-radius: 7px;
    background: rgba(1, 8, 16, 0.98);
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
    color: #c8eeff;
    font-size: 0.72rem;
    line-height: 1.45;
    white-space: normal;
    overflow-wrap: anywhere;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition:
      opacity 0.12s ease,
      visibility 0.12s ease;
  }
  .inline-edit-tooltip.above {
    top: auto;
    bottom: calc(100% + 8px);
  }
  .inline-edit-info-button:hover + .inline-edit-tooltip,
  .inline-edit-info-button:focus + .inline-edit-tooltip,
  .inline-edit-info-button:focus-visible + .inline-edit-tooltip,
  .inline-edit-info-button:global([data-gesture-hover]) + .inline-edit-tooltip {
    opacity: 1;
    visibility: visible;
  }
  .inline-edit-info-button:hover,
  .inline-edit-info-button:focus-visible,
  .inline-edit-info-button:global([data-gesture-hover]),
  .inline-edit-cancel:hover,
  .inline-edit-cancel:focus-visible,
  .inline-edit-cancel:global([data-gesture-hover]) {
    color: #00f3ff;
    filter: drop-shadow(0 0 4px rgba(0, 243, 255, 0.45));
    outline: none;
  }
  .inline-edit-save {
    border-color: rgba(0, 243, 255, 0.2);
    background: rgba(0, 243, 255, 0.04);
    color: rgba(0, 243, 255, 0.42);
  }
  .inline-edit-save.active {
    border-color: #00f3ff;
    background: #00f3ff;
    color: #001018;
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.28);
  }
  .inline-edit-save.active:hover,
  .inline-edit-save.active:focus-visible,
  .inline-edit-save.active:global([data-gesture-hover]) {
    border-color: #66fbff;
    background: #66fbff;
    box-shadow: 0 0 14px rgba(0, 243, 255, 0.48);
    outline: none;
  }
  .inline-edit-save:disabled {
    cursor: default;
    opacity: 0.48;
  }

  :global(html[data-pointer-source='mouse']) .user-text-content {
    cursor: text !important;
  }
  :global(html[data-pointer-source='mouse']) .inline-edit-textarea {
    cursor: text !important;
  }

  .sent-paste-list {
    align-self: flex-end;
    display: flex;
    flex-wrap: nowrap;
    gap: 7px;
    width: max-content;
    max-width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
    padding: 2px 2px 4px;
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 243, 255, 0.24) transparent;
  }
  .sent-paste-list::-webkit-scrollbar {
    height: 3px;
  }
  .sent-paste-list::-webkit-scrollbar-thumb {
    background: rgba(0, 243, 255, 0.24);
    border-radius: 2px;
  }
  .sent-paste-list:focus-visible {
    outline: 1px solid rgba(0, 243, 255, 0.45);
    outline-offset: -1px;
  }
  .sent-paste-chip {
    flex: 0 0 124px;
    display: grid;
    grid-template-columns: 24px auto 1fr;
    align-items: center;
    gap: 5px;
    min-width: 0;
    padding: 6px 8px;
    border: 1px solid rgba(0, 243, 255, 0.23);
    border-radius: 5px;
    background: rgba(0, 16, 25, 0.78);
    color: #c8eeff;
    text-align: start;
    font: inherit;
    font-size: 0.68rem;
    cursor: pointer;
  }
  .sent-paste-chip:hover,
  .sent-paste-chip:focus-visible {
    border-color: rgba(0, 243, 255, 0.58);
    outline: none;
  }
  .sent-paste-chip svg {
    grid-row: 1 / 3;
    width: 22px;
    height: 22px;
    color: #00f3ff;
  }
  .sent-paste-type {
    color: rgba(0, 243, 255, 0.7);
    font-size: 0.56rem;
    line-height: 1;
  }
  .sent-paste-name {
    grid-column: 2 / 4;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* ── Action bar under each bubble ─────────────────────────── */
  .msg-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-inline-start: 12px;
    height: 28px;
    flex: 0 0 28px;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity 0.12s ease;
  }
  .msg-actions.loading {
    visibility: hidden;
  }
  .assistant-actions {
    opacity: 1;
    pointer-events: auto;
    visibility: visible;
  }
  .assistant-actions.loading {
    visibility: visible;
  }
  .msg-block:hover > .msg-actions,
  .msg-block:focus-within > .msg-actions {
    opacity: 1;
    pointer-events: auto;
    visibility: visible;
  }
  :global(html[data-pointer-source='gesture']) .msg-actions {
    pointer-events: auto;
  }
  :global(
    html[data-pointer-source='gesture']
      .msg-block:has(.action-btn[data-gesture-hover])
      > .msg-actions
  ) {
    opacity: 1;
    visibility: visible;
  }
  .user-actions {
    padding-inline-start: 0;
    padding-inline-end: 12px;
    justify-content: flex-end;
  }
  .version-nav {
    display: inline-flex;
    align-items: center;
    gap: 1px;
    margin-inline-start: 2px;
  }
  .msg-actions .version-nav-btn {
    width: 22px;
  }
  .version-count {
    min-width: 2.4em;
    color: rgba(200, 238, 255, 0.72);
    font-size: 0.72rem;
    line-height: 1;
    text-align: center;
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
  }
  .message-time {
    color: #b8d5dd;
    font-size: 0.72rem;
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
  }
  .assistant-actions .timestamp-on-hover {
    opacity: 0;
    transition: opacity 0.12s ease;
  }
  .msg-block:hover > .assistant-actions .timestamp-on-hover {
    opacity: 1;
  }
  :global(
    html[data-pointer-source='gesture']
      .assistant-actions:has(.action-btn[data-gesture-hover])
      .timestamp-on-hover
  ) {
    opacity: 1;
  }

  .action-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: transparent;
    border: 1px solid transparent;
    color: rgba(200, 238, 255, 0.72);
    font-family: inherit;
    font-size: 0.75rem;
    letter-spacing: 0.5px;
    padding: 2px 7px 2px 5px;
    border-radius: 3px;
    cursor: pointer;
    transition:
      color 0.15s,
      border-color 0.15s,
      background 0.15s;
    user-select: none;
    -webkit-user-select: none;
  }
  .action-btn:focus-visible {
    outline: none;
    color: #00f3ff;
    filter: drop-shadow(0 0 3px rgba(0, 243, 255, 0.6));
  }
  .read-aloud-action {
    cursor: pointer;
  }
  .read-aloud-action.loading {
    color: #00f3ff;
  }
  .read-aloud-loading-icon {
    animation: read-aloud-pulse 1s ease-in-out infinite;
  }
  @keyframes read-aloud-pulse {
    0%,
    100% {
      opacity: 0.45;
      transform: scale(0.9);
    }
    50% {
      opacity: 1;
      transform: scale(1);
    }
  }
  .action-btn svg {
    width: 11px;
    height: 11px;
    flex-shrink: 0;
  }
  .msg-actions .icon-action {
    width: 28px;
    height: 28px;
    justify-content: center;
    padding: 5px;
    gap: 0;
    border-radius: 6px;
  }
  .msg-actions .icon-action svg {
    width: 16px;
    height: 16px;
  }
  .action-tooltip-wrapper {
    display: inline-flex;
  }
  :global(html:not([data-pointer-source='gesture'])) .action-btn:hover:not(:disabled),
  .action-btn:global([data-gesture-hover]):not(:disabled) {
    color: #00f3ff;
    border-color: rgba(0, 243, 255, 0.3);
    background: rgba(0, 243, 255, 0.06);
  }
  .action-btn.copied {
    color: #39ff14;
  }
  .action-btn.copied:hover,
  .action-btn.copied:global([data-gesture-hover]) {
    border-color: transparent;
    background: transparent;
    color: #39ff14;
  }
  .action-btn.ghost {
    color: rgba(200, 238, 255, 0.72);
  }
  .action-btn:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .read-aloud-notice {
    margin: 6px 0 0;
    color: #ffb6b6;
    font-size: 0.75rem;
    user-select: text;
    -webkit-user-select: text;
  }

  /* ── Typing indicator ─────────────────────────────────────── */
  .typing-indicator {
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 4px 0;
  }
  .typing-indicator span {
    display: inline-block;
    width: 6px;
    height: 6px;
    background: rgba(255, 170, 0, 0.7);
    border-radius: 50%;
    animation: typing-bounce 1.2s infinite ease-in-out;
  }
  .typing-indicator span:nth-child(1) {
    animation-delay: 0s;
  }
  .typing-indicator span:nth-child(2) {
    animation-delay: 0.2s;
  }
  .typing-indicator span:nth-child(3) {
    animation-delay: 0.4s;
  }

  @keyframes typing-bounce {
    0%,
    80%,
    100% {
      transform: translateY(0);
      opacity: 0.4;
    }
    40% {
      transform: translateY(-5px);
      opacity: 1;
    }
  }
</style>
