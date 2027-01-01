<!-- src/lib/components/chat/ChatInput.svelte -->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { convertZawgyiLines } from '$lib/features/chat/zawgyi';

  type PasteAttachment = { id: number; text: string; originalText?: string };
  type DraftLoadRequest = { revision: number; pastes: string[] };
  type ConversionNotice =
    | { kind: 'typed'; originalText: string; convertedText: string }
    | { kind: 'inline'; originalText: string; convertedText: string; start: number }
    | { kind: 'attachment'; attachmentId: number; originalText: string };

  let {
    inputValue,
    isLoading,
    isEditing = false,
    draftLoad = null,
    onSend,
    onInputChange,
    onDraftChange = () => {},
    onCancelEdit = () => {},
    onStop,
    onOpenPaste,
  } = $props<{
    inputValue: string;
    isLoading: boolean;
    isEditing?: boolean;
    draftLoad?: DraftLoadRequest | null;
    onSend: (typedText: string, pastedTexts: string[]) => void;
    onInputChange: (value: string) => void;
    onDraftChange?: (typedText: string, pastedTexts: string[]) => void;
    onCancelEdit?: () => void;
    onStop: () => void;
    onOpenPaste: (text: string) => void;
  }>();

  let textarea = $state<HTMLTextAreaElement | null>(null);
  let compactMirror = $state<HTMLTextAreaElement | null>(null);
  let compactWidthMarker = $state<HTMLSpanElement | null>(null);
  let composerControls = $state<HTMLDivElement | null>(null);
  let footerRight = $state<HTMLDivElement | null>(null);
  let pastedAttachments = $state<PasteAttachment[]>([]);
  let conversionNotice = $state<ConversionNotice | null>(null);
  let typedUnicodeText = $state('');
  let pasteEditUndo: {
    attachment: PasteAttachment;
    index: number;
    previousInputValue: string;
    previousConversionNotice: ConversionNotice | null;
  } | null = null;
  let nextPasteId = 0;
  let appliedDraftRevision = 0;
  let isExpanded = $state(false);
  let textareaScrollable = $state(false);
  let textareaHeight = $state(24);
  let resizeRequestId = 0;

  const MAX_H = 114;
  const SINGLE_LINE_H = 24;
  const LARGE_PASTE_MIN_LINES = 5;
  const LARGE_PASTE_MIN_CHARS = 1000;

  onMount(() => {
    textarea?.focus();
  });

  $effect(() => {
    const request = draftLoad;
    if (!request || request.revision === appliedDraftRevision) return;
    appliedDraftRevision = request.revision;
    pastedAttachments = request.pastes.map((text: string) => ({ id: nextPasteId++, text }));
    conversionNotice = null;
    pasteEditUndo = null;
    void tick().then(() => textarea?.focus());
  });

  $effect(() => {
    const text = inputValue;
    const timeout = setTimeout(() => {
      const conversion = convertZawgyiLines(text);
      typedUnicodeText = conversion.changed ? conversion.text : '';
    }, 180);
    return () => clearTimeout(timeout);
  });

  let isMultiline = $derived(isExpanded);
  let hasText = $derived(Boolean(inputValue.trim() || pastedAttachments.length > 0));
  function getLineCount(value: string) {
    return value.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').length;
  }

  function getPastedPreview(value: string) {
    const line = value.split(/\r\n?|\n/).find((item) => item.trim()) ?? '';
    const segments =
      typeof Intl.Segmenter === 'function'
        ? Array.from(
            new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(line),
            (part) => part.segment,
          )
        : Array.from(line);
    return segments.length > 60 ? `${segments.slice(0, 59).join('')}…` : line;
  }

  function notifyDraftChange(typedText = inputValue) {
    onDraftChange(
      typedText,
      pastedAttachments.map((attachment) => attachment.text),
    );
  }

  function updateCompactWidth() {
    const marker = compactWidthMarker;
    const mirror = compactMirror;
    if (!marker || !mirror) return;
    const width = marker.getBoundingClientRect().width;
    if (width > 0) mirror.style.width = `${width}px`;
  }

  function shouldExpand(value: string) {
    const mirror = compactMirror;
    if (!mirror) return value.includes('\n');
    updateCompactWidth();
    mirror.value = value;
    mirror.style.height = 'auto';
    const contentHeight = mirror.scrollHeight;
    const style = getComputedStyle(mirror);
    const lineHeight = parseFloat(style.lineHeight);
    const verticalPadding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const singleLineHeight = Math.max(SINGLE_LINE_H, lineHeight + verticalPadding + 1);
    return value.includes('\n') || contentHeight > singleLineHeight;
  }

  function updateTextareaHeight() {
    const element = textarea;
    if (!element) return;
    if (!isExpanded) {
      textareaHeight = SINGLE_LINE_H;
      textareaScrollable = false;
      element.style.height = `${SINGLE_LINE_H}px`;
      element.style.minHeight = '';
      return;
    }

    element.style.height = 'auto';
    element.style.minHeight = '0';
    const height = Math.min(Math.max(element.scrollHeight, SINGLE_LINE_H), MAX_H);
    textareaHeight = height;
    textareaScrollable = element.scrollHeight > height;
    element.style.height = `${height}px`;
    element.style.minHeight = '';
  }

  async function recheckExpansion(value: string) {
    const requestId = ++resizeRequestId;
    const nextExpanded = shouldExpand(value);
    if (isExpanded !== nextExpanded) isExpanded = nextExpanded;
    await tick();
    if (requestId !== resizeRequestId) return;
    updateTextareaHeight();
  }

  $effect(() => {
    const value = inputValue;
    if (textarea && compactMirror && compactWidthMarker) void recheckExpansion(value);
  });

  $effect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const controls = composerControls;
    const right = footerRight;
    if (!controls || !right) return;

    const observer = new ResizeObserver(() => {
      updateCompactWidth();
      void recheckExpansion(inputValue);
    });
    observer.observe(controls);
    observer.observe(right);
    return () => observer.disconnect();
  });

  function handleKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && pasteEditUndo) {
      e.preventDefault();
      const restored = [...pastedAttachments];
      restored.splice(pasteEditUndo.index, 0, pasteEditUndo.attachment);
      pastedAttachments = restored;
      onInputChange(pasteEditUndo.previousInputValue);
      conversionNotice = pasteEditUndo.previousConversionNotice;
      notifyDraftChange(pasteEditUndo.previousInputValue);
      pasteEditUndo = null;
      return;
    }

    if (e.key !== 'Enter' || e.isComposing || e.shiftKey) return;
    if (e.target !== textarea) return;
    if (isLoading) return;
    e.preventDefault();
    handleSend();
  }

  function handleTextareaWheel(event: WheelEvent) {
    const element = event.currentTarget;
    if (!(element instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.deltaY || element.scrollHeight <= element.clientHeight) return;

    const delta =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY * 20
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? event.deltaY * Math.max(element.clientHeight, 1)
          : event.deltaY;
    const maxScroll = element.scrollHeight - element.clientHeight;
    const nextScroll = Math.max(0, Math.min(element.scrollTop + delta, maxScroll));
    if (nextScroll === element.scrollTop) return;

    element.scrollTop = nextScroll;
  }

  function movePasteToDraft(index: number, attachment: PasteAttachment) {
    pasteEditUndo = {
      attachment,
      index,
      previousInputValue: inputValue,
      previousConversionNotice: conversionNotice,
    };
    pastedAttachments = pastedAttachments.filter((item) => item.id !== attachment.id);
    if (attachment.originalText !== undefined) {
      conversionNotice = {
        kind: 'typed',
        originalText: attachment.originalText,
        convertedText: attachment.text,
      };
    } else if (
      conversionNotice?.kind === 'attachment' &&
      conversionNotice.attachmentId === attachment.id
    ) {
      conversionNotice = null;
    }
    onInputChange(attachment.text);
    notifyDraftChange(attachment.text);
    void tick().then(() => {
      textarea?.focus();
      const end = attachment.text.length;
      textarea?.setSelectionRange(end, end);
    });
  }

  function handlePaste(event: ClipboardEvent) {
    pasteEditUndo = null;
    const originalText = event.clipboardData?.getData('text/plain') ?? '';
    if (!originalText.trim()) return;

    event.preventDefault();
    conversionNotice = null;
    const conversion = convertZawgyiLines(originalText);
    const text = conversion.text;
    const lineCount = getLineCount(text);
    if (lineCount >= LARGE_PASTE_MIN_LINES || text.length >= LARGE_PASTE_MIN_CHARS) {
      const attachment: PasteAttachment = {
        id: nextPasteId++,
        text,
        ...(conversion.changed ? { originalText } : {}),
      };
      pastedAttachments = [...pastedAttachments, attachment];
      notifyDraftChange();
      if (conversion.changed) {
        conversionNotice = {
          kind: 'attachment',
          attachmentId: attachment.id,
          originalText,
        };
      }
      return;
    }

    const start = textarea?.selectionStart ?? inputValue.length;
    const end = textarea?.selectionEnd ?? start;
    const nextValue = `${inputValue.slice(0, start)}${text}${inputValue.slice(end)}`;
    onInputChange(nextValue);
    notifyDraftChange(nextValue);
    if (conversion.changed) {
      conversionNotice = { kind: 'inline', originalText, convertedText: text, start };
    }
    void tick().then(() => {
      const caret = start + text.length;
      textarea?.focus();
      textarea?.setSelectionRange(caret, caret);
    });
  }

  function handleInput(value: string) {
    if (conversionNotice?.kind === 'typed' || conversionNotice?.kind === 'inline') {
      conversionNotice = null;
    }
    pasteEditUndo = null;
    onInputChange(value);
    notifyDraftChange(value);
  }

  function convertTypedText() {
    const conversion = convertZawgyiLines(inputValue);
    if (!conversion.changed) return;
    conversionNotice = {
      kind: 'typed',
      originalText: inputValue,
      convertedText: conversion.text,
    };
    typedUnicodeText = '';
    onInputChange(conversion.text);
    notifyDraftChange(conversion.text);
  }

  function restoreOriginalText() {
    const notice = conversionNotice;
    if (!notice) return;
    pasteEditUndo = null;
    let restoredTypedText = inputValue;

    if (notice.kind === 'attachment') {
      pastedAttachments = pastedAttachments.map((attachment) =>
        attachment.id === notice.attachmentId
          ? { ...attachment, text: notice.originalText, originalText: undefined }
          : attachment,
      );
    } else if (notice.kind === 'typed' && inputValue === notice.convertedText) {
      restoredTypedText = notice.originalText;
      onInputChange(restoredTypedText);
    } else if (notice.kind === 'inline') {
      const end = notice.start + notice.convertedText.length;
      if (inputValue.slice(notice.start, end) === notice.convertedText) {
        restoredTypedText = `${inputValue.slice(0, notice.start)}${notice.originalText}${inputValue.slice(end)}`;
        onInputChange(restoredTypedText);
      }
    }
    conversionNotice = null;
    notifyDraftChange(restoredTypedText);
  }

  function handleAttachmentWheel(event: WheelEvent) {
    const container = event.currentTarget;
    if (!(container instanceof HTMLElement)) return;
    const delta = event.deltaY || event.deltaX;
    if (!delta) return;

    const maxScroll = container.scrollWidth - container.clientWidth;
    const nextScroll = Math.max(0, Math.min(container.scrollLeft + delta, maxScroll));
    if (nextScroll === container.scrollLeft) return;

    event.preventDefault();
    event.stopPropagation();
    container.scrollLeft = nextScroll;
  }

  function handleSend() {
    if (isLoading) return;
    const pastedTexts = pastedAttachments.map((attachment) => attachment.text);
    if (!inputValue.trim() && !pastedTexts.some((text) => text.trim())) return;
    const shouldRestoreFocus = composerControls?.contains(document.activeElement) ?? false;
    onSend(inputValue, pastedTexts);
    pastedAttachments = [];
    pasteEditUndo = null;
    conversionNotice = null;
    notifyDraftChange('');
    if (shouldRestoreFocus) {
      void tick().then(() => textarea?.focus({ preventScroll: true }));
    }
  }
</script>

<div
  class="composer"
  class:active={!isLoading}
  class:multiline={isMultiline}
  style="--textarea-height: {textareaHeight}px"
>
  {#if isEditing}
    <div class="composer-editing">
      <span>Editing message</span>
      <button type="button" class="composer-edit-cancel" onclick={onCancelEdit}>Cancel edit</button>
    </div>
  {/if}
  {#if pastedAttachments.length > 0}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="pasted-attachments"
      role="region"
      aria-label="Pasted attachments"
      tabindex="0"
      onwheel={handleAttachmentWheel}
    >
      {#each pastedAttachments as attachment (attachment.id)}
        {@const pastedLineCount = getLineCount(attachment.text)}
        {@const pastedPreview = getPastedPreview(attachment.text)}
        <div class="pasted-attachment">
          <button
            class="pasted-content-button"
            type="button"
            aria-label="View pasted content"
            onclick={() => onOpenPaste(attachment.text)}
          >
            <span class="pasted-preview" title={attachment.text}>{pastedPreview}</span>
            <span class="pasted-meta">
              Pasted · {pastedLineCount}
              {pastedLineCount === 1 ? 'line' : 'lines'}
            </span>
          </button>

          <div class="paste-actions">
            <button
              class="paste-action gesture-hoverable"
              type="button"
              title="Edit pasted text"
              aria-label="Edit pasted text"
              onclick={() => movePasteToDraft(pastedAttachments.indexOf(attachment), attachment)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="m16 5 3 3M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16z" />
              </svg>
            </button>
            <button
              class="paste-action gesture-hoverable"
              type="button"
              title="Remove pasted text"
              aria-label="Remove pasted text"
              onclick={() => {
                pastedAttachments = pastedAttachments.filter((item) => item.id !== attachment.id);
                if (
                  conversionNotice?.kind === 'attachment' &&
                  conversionNotice.attachmentId === attachment.id
                ) {
                  conversionNotice = null;
                }
                pasteEditUndo = null;
                notifyDraftChange();
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  {#if conversionNotice}
    <div class="conversion-notice" role="status">
      <span>Zawgyi စာကို Unicode ပြောင်းထားပါတယ် ·</span>
      <button type="button" onclick={restoreOriginalText}>မူရင်းပြန်ထား</button>
    </div>
  {:else if typedUnicodeText}
    <div class="conversion-notice" role="status">
      <button type="button" onclick={convertTypedText}>Unicode ပြောင်းမည်</button>
    </div>
  {/if}

  <div bind:this={composerControls} class="composer-controls">
    <span bind:this={compactWidthMarker} class="compact-width-marker" aria-hidden="true"></span>
    <textarea
      bind:this={compactMirror}
      class="compact-mirror"
      aria-hidden="true"
      tabindex="-1"
      readonly
      rows="1"
      wrap="soft"
      value={inputValue}
      spellcheck="false"></textarea>
    <textarea
      bind:this={textarea}
      rows="1"
      wrap="soft"
      placeholder="Write a message..."
      value={inputValue}
      oninput={(e) => handleInput(e.currentTarget.value)}
      onpaste={handlePaste}
      onkeydown={handleKeydown}
      onwheel={handleTextareaWheel}
      class:scrollable={textareaScrollable}
      spellcheck="false"
      autocomplete="off"></textarea>

    <div class="composer-footer">
      <div class="footer-left">
        <button
          class="icon-btn gesture-hoverable"
          title="Attach file (coming soon)"
          aria-label="Attach file"
          disabled
          type="button"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
      </div>

      <div bind:this={footerRight} class="footer-right">
        <button
          class="mic-btn gesture-hoverable"
          title="Voice input (coming soon)"
          aria-label="Voice input (coming soon)"
          disabled
          type="button"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" />
          </svg>
        </button>

        {#if isLoading}
          <button
            class="stop-btn gesture-hoverable"
            title="Stop generation"
            aria-label="Stop generation"
            type="button"
            onclick={onStop}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="6" width="12" height="12" rx="1" />
            </svg>
          </button>
        {:else if hasText}
          <button
            class="send-btn gesture-hoverable"
            onclick={handleSend}
            aria-label={isEditing ? 'Update message' : 'Send message'}
            title={isEditing ? 'Update message' : 'Send message'}
            type="button"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M12 19V5m-7 7 7-7 7 7" />
            </svg>
          </button>
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  /* ── Shell ───────────────────────────────────────────────── */
  .composer {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    border: 1px solid rgba(0, 243, 255, 0.2);
    border-radius: 10px;
    background: rgba(1, 8, 16, 0.75);
    transition: border-color 0.2s;
    overflow: visible;
  }
  .composer:focus-within {
    border-color: rgba(0, 243, 255, 0.6);
    box-shadow:
      0 0 0 1px rgba(0, 243, 255, 0.08),
      0 0 20px rgba(0, 243, 255, 0.1) inset;
  }

  .conversion-notice {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px 0;
    color: rgba(0, 243, 255, 0.62);
    font-size: 0.68rem;
  }
  .conversion-notice button {
    padding: 0;
    border: 0;
    background: transparent;
    color: #00f3ff;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .composer-editing {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px 0;
    color: #c8eeff;
    font-size: 0.72rem;
  }
  .composer-edit-cancel {
    padding: 0;
    border: 0;
    background: transparent;
    color: #00f3ff;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .composer-controls {
    display: grid;
    box-sizing: border-box;
    grid-template-columns: 30px minmax(0, 1fr) auto;
    grid-template-rows: 52px;
    align-items: center;
    gap: 0 8px;
    min-width: 0;
    width: 100%;
    max-width: 100%;
    overflow: hidden;
    padding: 0 8px;
  }
  .compact-width-marker {
    grid-column: 2;
    grid-row: 1;
    width: 100%;
    height: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .composer.multiline .composer-controls {
    grid-template-rows: var(--textarea-height) 30px;
    min-height: 0;
    gap: 0 8px;
    padding: 8px 10px 6px;
  }

  .composer-controls > textarea {
    grid-column: 2;
    grid-row: 1;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    height: 24px;
    min-height: 24px;
    max-height: 114px;
    padding: 0 6px;
    background: transparent;
    border: 0;
    outline: none;
    resize: none;
    color: #c8eeff;
    caret-color: #00f3ff;
    font-family: inherit;
    font-size: var(--chat-content-font-size);
    line-height: 1.45;
    letter-spacing: 0;
    overflow-x: hidden;
    overflow-y: hidden;
    white-space: pre-wrap;
    user-select: text;
    -webkit-user-select: text;
    touch-action: pan-y;
    overscroll-behavior-y: contain;
  }
  .composer.multiline .composer-controls > textarea {
    grid-column: 1 / -1;
    align-self: stretch;
    height: var(--textarea-height);
    min-height: var(--textarea-height);
    padding: 4px;
    overflow-y: hidden;
    white-space: pre-wrap;
  }
  .composer.multiline .composer-controls > textarea.scrollable {
    overflow-y: auto;
  }
  .composer-controls > textarea.compact-mirror,
  .composer.multiline .composer-controls > textarea.compact-mirror {
    position: fixed;
    top: 0;
    left: -10000px;
    grid-column: auto;
    grid-row: auto;
    width: 0;
    height: auto;
    min-height: 0;
    max-height: none;
    padding: 0 6px;
    box-sizing: border-box;
    border: 0;
    overflow: hidden;
    resize: none;
    visibility: hidden;
    pointer-events: none;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    font-family: inherit;
    font-size: var(--chat-content-font-size);
    line-height: 1.45;
  }
  .composer-controls > textarea::placeholder {
    color: rgba(0, 243, 255, 0.5);
  }
  .composer-controls > textarea:disabled {
    color: #888888;
    cursor: default;
  }
  .composer-controls > textarea::-webkit-scrollbar {
    width: var(--chat-scrollbar-size, 4px);
  }
  .composer-controls > textarea::-webkit-scrollbar-thumb {
    background: rgba(0, 243, 255, 0.2);
    border-radius: 2px;
  }

  .composer-footer {
    display: contents;
  }
  .footer-left {
    grid-column: 1;
    grid-row: 1;
  }
  .footer-right {
    grid-column: 3;
    grid-row: 1;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .composer.multiline .footer-left,
  .composer.multiline .footer-right {
    grid-row: 2;
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    background: transparent;
    border: 0;
    border-radius: 50%;
    color: rgba(0, 243, 255, 0.75);
    cursor: pointer;
    transition:
      color 0.15s,
      border-color 0.15s,
      background 0.15s;
    user-select: none;
    -webkit-user-select: none;
  }
  .icon-btn svg {
    width: 20px;
    height: 20px;
  }
  :global(html:not([data-pointer-source='gesture'])) .icon-btn:hover:not(:disabled),
  .icon-btn:global([data-gesture-hover]):not(:disabled) {
    color: rgba(0, 243, 255, 0.75);
    background: rgba(0, 243, 255, 0.07);
  }
  .icon-btn:disabled {
    cursor: default;
  }

  .send-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    background: transparent;
    border: 1px solid #00f3ff;
    border-radius: 4px;
    color: rgba(0, 243, 255, 0.75);
    font-family: inherit;
    padding: 0;
    cursor: pointer;
    transition:
      border-color 0.15s,
      box-shadow 0.15s,
      background 0.15s;
    user-select: none;
    -webkit-user-select: none;
  }
  .send-btn svg {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
  }
  :global(html:not([data-pointer-source='gesture'])) .send-btn:hover:not(:disabled),
  .send-btn:global([data-gesture-hover]):not(:disabled) {
    border-color: #00ffff;
    background: rgba(0, 243, 255, 0.08);
    box-shadow:
      0 0 10px rgba(0, 243, 255, 0.4),
      inset 0 0 10px rgba(0, 243, 255, 0.1);
  }
  .send-btn:disabled {
    cursor: default;
  }

  .mic-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: rgba(0, 243, 255, 0.75);
    cursor: pointer;
    transition:
      background 0.15s,
      color 0.15s;
  }
  .mic-btn svg {
    width: 20px;
    height: 20px;
  }
  :global(html:not([data-pointer-source='gesture'])) .mic-btn:hover:not(:disabled),
  .mic-btn:global([data-gesture-hover]):not(:disabled) {
    color: #00f3ff;
    background: rgba(0, 243, 255, 0.07);
  }

  /* ── Pasted attachment ───────────────────────────────────── */
  .pasted-attachments {
    display: flex;
    flex-wrap: nowrap;
    gap: 10px;
    max-width: 100%;
    padding: 8px 10px 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 243, 255, 0.2) transparent;
    mask-image: linear-gradient(90deg, transparent, #000 14px, #000 calc(100% - 14px), transparent);
  }
  .pasted-attachments:focus-visible {
    outline: 1px solid rgba(0, 243, 255, 0.45);
    outline-offset: -1px;
  }
  .pasted-attachments::-webkit-scrollbar {
    height: 3px;
  }
  .pasted-attachments::-webkit-scrollbar-track {
    background: transparent;
  }
  .pasted-attachments::-webkit-scrollbar-thumb {
    background: rgba(0, 243, 255, 0.2);
    border-radius: 2px;
  }
  .pasted-attachment {
    position: relative;
    flex: 0 0 150px;
    box-sizing: border-box;
    min-width: 0;
    min-height: 56px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: center;
    gap: 2px;
    margin: 0;
    padding: 8px 30px 8px 8px;
    border: 1px solid rgba(0, 243, 255, 0.22);
    border-radius: 8px;
    background: rgba(0, 243, 255, 0.035);
  }
  .pasted-content-button {
    display: grid;
    min-width: 0;
    gap: 2px;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .pasted-preview {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: rgba(0, 243, 255, 0.75);
    font-size: 0.78rem;
  }
  .pasted-meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: rgba(0, 243, 255, 0.35);
    font-size: 0.65rem;
  }
  .paste-actions {
    position: absolute;
    top: 2px;
    right: 2px;
    display: flex;
    align-items: center;
    gap: 0;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.12s;
  }
  .pasted-attachment:hover .paste-actions,
  .pasted-attachment:focus-within .paste-actions,
  :global(html[data-pointer-source='gesture']) .paste-actions {
    opacity: 1;
    visibility: visible;
  }
  .paste-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: rgba(0, 243, 255, 0.75);
    cursor: pointer;
  }
  .paste-action svg {
    width: 15px;
    height: 15px;
  }
  .paste-action:hover {
    background: rgba(0, 243, 255, 0.08);
    color: #00f3ff;
  }
  .stop-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    background: rgba(255, 60, 60, 0.08);
    border: 1px solid rgba(255, 80, 80, 0.3);
    border-radius: 4px;
    color: rgba(255, 120, 120, 0.9);
    cursor: pointer;
    transition:
      background 0.15s,
      box-shadow 0.15s;
    user-select: none;
    -webkit-user-select: none;
  }
  .stop-btn svg {
    width: 13px;
    height: 13px;
    flex-shrink: 0;
  }
  :global(html:not([data-pointer-source='gesture'])) .stop-btn:hover,
  .stop-btn:global([data-gesture-hover]) {
    background: rgba(255, 60, 60, 0.18);
    box-shadow: 0 0 8px rgba(255, 60, 60, 0.25);
  }
</style>
