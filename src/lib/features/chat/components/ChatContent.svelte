<!-- src/lib/components/chat/ChatContent.svelte -->
<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import ChatFeed from './ChatFeed.svelte';
  import ChatInput from './ChatInput.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';
  import { readAloud } from '$lib/features/chat/services/readAloud.svelte';

  let inputValue = $state('');
  let editingMessageIndex = $state<number | null>(null);
  let scrollRequest = $state(0);
  let pastedContent = $state<{
    text: string;
    heading: string;
    downloadFilename?: string;
  } | null>(null);
  let previewCopied = $state(false);
  let previewActionError = $state<string | null>(null);
  let contentEl = $state<HTMLDivElement | null>(null);
  let previewCloseButton = $state<HTMLButtonElement | null>(null);

  function handleCardWheel(event: WheelEvent) {
    const target = event.target;
    if (!(target instanceof Element) || target.closest('.terminal-feed')) return;
    if (target.closest('textarea:not(.compact-mirror)')) return;
    if (target.closest('.pasted-content-overlay')) return;

    const feed = contentEl?.querySelector<HTMLElement>('.terminal-feed');
    if (!feed || !event.deltaY) return;

    const multiplier =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 20
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? Math.max(feed.clientHeight, 1)
          : 1;
    event.preventDefault();
    feed.scrollTop += event.deltaY * multiplier;
  }

  function sendMessage(typedText: string, pastedTexts: string[]) {
    if (chatState.isLoading) return;
    if (!typedText.trim() && !pastedTexts.some((text) => text.trim())) return;
    readAloud.stop();
    editingMessageIndex = null;
    void chatState.sendMessage(typedText, pastedTexts);
    inputValue = '';
    scrollRequest += 1;
  }

  function startEditing(index: number) {
    if (chatState.isLoading) return;
    editingMessageIndex = index;
  }

  function cancelEditing() {
    editingMessageIndex = null;
  }

  function handleInputChange(value: string) {
    inputValue = value;
  }

  function openPastePreview(text: string, downloadFilename?: string) {
    pastedContent = { text, heading: 'Pasted content', downloadFilename };
    previewCopied = false;
    previewActionError = null;
  }

  async function copyPreviewText() {
    if (!pastedContent) return;
    try {
      await navigator.clipboard.writeText(pastedContent.text);
      previewCopied = true;
      previewActionError = null;
    } catch {
      previewActionError = 'Could not copy text. Check clipboard permissions and try again.';
    }
  }

  function downloadPreviewText() {
    if (!pastedContent?.downloadFilename) return;
    const url = URL.createObjectURL(
      new Blob([pastedContent.text], { type: 'text/plain;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = pastedContent.downloadFilename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    if (pastedContent !== null) {
      event.preventDefault();
      event.stopPropagation();
      pastedContent = null;
      return;
    }
    if (!chatState.isLoading) return;
    event.preventDefault();
    chatState.stopGeneration();
  }

  function getLineCount(text: string): string {
    const lineCount = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').length;
    const formattedCount = new Intl.NumberFormat().format(lineCount);
    return `${formattedCount} ${lineCount === 1 ? 'line' : 'lines'}`;
  }

  function getSizeLabel(text: string): string {
    const bytes = new TextEncoder().encode(text).length;
    return `${(Math.ceil(bytes / 102.4) / 10).toFixed(1)} kB`;
  }

  $effect(() => {
    if (pastedContent !== null) {
      void tick().then(() => previewCloseButton?.focus());
    }
  });

  onDestroy(() => readAloud.stop());
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={contentEl} class="window-body" onkeydown={handleKeydown} onwheel={handleCardWheel}>
  <ChatFeed
    messages={chatState.messages}
    isLoading={chatState.isLoading}
    {scrollRequest}
    onOpenPaste={(text) => openPastePreview(text, 'Pasted text.txt')}
    {editingMessageIndex}
    onEdit={(index) => startEditing(index)}
    onCancelEdit={cancelEditing}
    onSelectVersion={(userIndex, versionIndex) =>
      chatState.selectTurnVersion(userIndex, versionIndex)}
  />
  <ChatInput
    {inputValue}
    isLoading={chatState.isLoading}
    onSend={sendMessage}
    onInputChange={handleInputChange}
    onStop={() => chatState.stopGeneration()}
    onOpenPaste={(text) => openPastePreview(text, 'Pasted content')}
  />
  {#if pastedContent !== null}
    <div class="pasted-content-overlay">
      <button
        class="pasted-content-backdrop"
        type="button"
        aria-label="Close pasted content"
        onclick={() => (pastedContent = null)}
      ></button>
      <dialog
        open
        class="pasted-content-dialog"
        tabindex="-1"
        aria-modal="true"
        aria-labelledby="pasted-content-title"
      >
        <header class="pasted-content-header">
          <div>
            <h2 id="pasted-content-title">{pastedContent.heading}</h2>
            <p>
              {getSizeLabel(pastedContent.text)} • {getLineCount(pastedContent.text)} • Formatting may
              be inconsistent from source
            </p>
            {#if pastedContent.downloadFilename}
              <div class="pasted-content-actions">
                <button
                  type="button"
                  class="pasted-content-action gesture-hoverable"
                  onclick={copyPreviewText}
                >
                  {previewCopied ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  class="pasted-content-action gesture-hoverable"
                  onclick={downloadPreviewText}
                >
                  Download
                </button>
              </div>
            {/if}
            {#if previewActionError}
              <p class="pasted-content-error" role="alert">{previewActionError}</p>
            {/if}
          </div>
          <button
            bind:this={previewCloseButton}
            class="pasted-content-close gesture-hoverable"
            type="button"
            aria-label="Close pasted content"
            onclick={() => (pastedContent = null)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <pre class="pasted-content-text" tabindex="0">{pastedContent.text}</pre>
      </dialog>
    </div>
  {/if}
</div>

<style>
  .window-body {
    --chat-scrollbar-size: 4px;
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-width: 100%;
    padding: 12px;
    gap: 10px;
    overflow: hidden;
  }

  .pasted-content-overlay {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    padding: 16px;
  }

  .pasted-content-backdrop {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
    background: rgba(0, 0, 0, 0.72);
    cursor: default;
  }

  .pasted-content-dialog {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    margin: 0;
    width: min(640px, 100%);
    max-height: 100%;
    min-height: 0;
    box-sizing: border-box;
    padding: 18px;
    border: 1px solid rgba(0, 243, 255, 0.45);
    border-radius: 16px;
    background: rgba(1, 8, 16, 0.98);
    box-shadow: 0 0 18px rgba(0, 243, 255, 0.15);
    overflow: hidden;
  }

  .pasted-content-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
  }

  .pasted-content-header h2,
  .pasted-content-header p {
    margin: 0;
  }

  .pasted-content-header h2 {
    color: #00f3ff;
    font-size: 0.9rem;
  }

  .pasted-content-header p {
    margin-top: 4px;
    color: rgba(0, 243, 255, 0.55);
    font-size: 0.72rem;
    line-height: 1.5;
  }

  .pasted-content-actions {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }

  .pasted-content-action {
    padding: 4px 8px;
    border: 1px solid rgba(0, 243, 255, 0.3);
    border-radius: 4px;
    background: transparent;
    color: #c8eeff;
    font: inherit;
    font-size: 0.7rem;
    cursor: pointer;
  }

  .pasted-content-action:hover,
  .pasted-content-action:focus-visible,
  .pasted-content-action:global([data-gesture-hover]) {
    border-color: #00f3ff;
    color: #00f3ff;
    outline: none;
    background: rgba(0, 243, 255, 0.08);
  }

  .pasted-content-header .pasted-content-error {
    color: #ffb6b6;
  }

  .pasted-content-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 32px;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: rgba(200, 238, 255, 0.72);
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
  }
  .pasted-content-close svg {
    width: 18px;
    height: 18px;
  }
  .pasted-content-close:hover,
  .pasted-content-close:focus-visible,
  .pasted-content-close:global([data-gesture-hover]) {
    color: #00f3ff;
    filter: drop-shadow(0 0 4px rgba(0, 243, 255, 0.55));
    outline: none;
  }

  .pasted-content-text {
    flex: 1 1 auto;
    min-height: 0;
    margin: 0;
    overflow: auto;
    padding: 12px;
    border: 1px solid rgba(0, 243, 255, 0.24);
    border-radius: 12px;
    color: #c8eeff;
    font-family: 'SF Mono', 'Consolas', 'Courier New', Courier, monospace;
    font-size: 0.75rem;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
    -webkit-user-select: text;
  }

  :global(html[data-pointer-source='mouse']) .pasted-content-text {
    cursor: text !important;
  }

  .pasted-content-text:focus-visible {
    outline: 1px solid rgba(0, 243, 255, 0.45);
    outline-offset: -2px;
  }
</style>
