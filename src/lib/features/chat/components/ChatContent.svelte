<!-- src/lib/components/chat/ChatContent.svelte -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { ChatMessage } from '$lib/types';
  import ChatFeed from './ChatFeed.svelte';
  import ChatInput from './ChatInput.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';

  let inputValue = $state('');
  let draftPastes = $state<string[]>([]);
  let draftLoadRequest = $state<{ revision: number; pastes: string[] } | null>(null);
  let editingMessageIndex = $state<number | null>(null);
  let scrollRequest = $state(0);
  let draftBeforeEdit: { text: string; pastes: string[] } | null = null;
  let draftRevision = 0;
  let pastedContent = $state<{
    text: string;
    title: string;
    downloadable: boolean;
  } | null>(null);
  let previewCopied = $state(false);
  let previewActionError = $state<string | null>(null);
  let contentEl = $state<HTMLDivElement | null>(null);
  let previewCloseButton = $state<HTMLButtonElement | null>(null);

  function handleCardWheel(event: WheelEvent) {
    const target = event.target;
    if (!(target instanceof Element) || target.closest('.terminal-feed')) return;

    const feed = contentEl?.querySelector<HTMLElement>('.terminal-feed');
    if (!feed || !event.deltaY) return;

    const textarea = target.closest<HTMLTextAreaElement>('textarea:not(.compact-mirror)');
    if (textarea && textarea.scrollHeight > textarea.clientHeight) {
      const maxScroll = textarea.scrollHeight - textarea.clientHeight;
      const canScroll = event.deltaY < 0 ? textarea.scrollTop > 0 : textarea.scrollTop < maxScroll;
      if (canScroll) return;
    }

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
    if (editingMessageIndex !== null) {
      void chatState.editLastUserMessage(editingMessageIndex, typedText, pastedTexts);
      editingMessageIndex = null;
      draftBeforeEdit = null;
    } else {
      void chatState.sendMessage(typedText, pastedTexts);
    }
    inputValue = '';
    draftPastes = [];
    scrollRequest += 1;
  }

  function startEditing(index: number, message: ChatMessage) {
    if (chatState.isLoading || message.type !== 'user') return;
    const lastUserIndex = chatState.messages.map((item) => item.type).lastIndexOf('user');
    if (index !== lastUserIndex) return;

    draftBeforeEdit = { text: inputValue, pastes: [...draftPastes] };
    editingMessageIndex = index;
    inputValue = message.text;
    draftPastes = [...(message.pastes ?? [])];
    draftLoadRequest = { revision: ++draftRevision, pastes: [...draftPastes] };
  }

  function cancelEditing() {
    const draft = draftBeforeEdit;
    editingMessageIndex = null;
    draftBeforeEdit = null;
    if (!draft) return;
    inputValue = draft.text;
    draftPastes = [...draft.pastes];
    draftLoadRequest = { revision: ++draftRevision, pastes: [...draft.pastes] };
  }

  function handleInputChange(value: string) {
    inputValue = value;
  }

  function handleDraftChange(typedText: string, pastedTexts: string[]) {
    inputValue = typedText;
    draftPastes = [...pastedTexts];
  }

  function openPastePreview(text: string, title: string, downloadable = false) {
    pastedContent = { text, title, downloadable };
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
    if (!pastedContent?.downloadable) return;
    const url = URL.createObjectURL(
      new Blob([pastedContent.text], { type: 'text/plain;charset=utf-8' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = pastedContent.title;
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

  function getLineCount(text: string): number {
    return text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').length;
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
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={contentEl} class="window-body" onkeydown={handleKeydown} onwheel={handleCardWheel}>
  <ChatFeed
    messages={chatState.messages}
    isLoading={chatState.isLoading}
    {scrollRequest}
    onOpenPaste={(text) => openPastePreview(text, 'Pasted text.txt', true)}
    onEdit={startEditing}
    onSelectVersion={(userIndex, versionIndex) =>
      chatState.selectTurnVersion(userIndex, versionIndex)}
  />
  <ChatInput
    {inputValue}
    isLoading={chatState.isLoading}
    isEditing={editingMessageIndex !== null}
    draftLoad={draftLoadRequest}
    onSend={sendMessage}
    onInputChange={handleInputChange}
    onDraftChange={handleDraftChange}
    onCancelEdit={cancelEditing}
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
        aria-modal="true"
        aria-labelledby="pasted-content-title"
      >
        <header class="pasted-content-header">
          <div>
            <h2 id="pasted-content-title">{pastedContent.title}</h2>
            <p>{getSizeLabel(pastedContent.text)} · {getLineCount(pastedContent.text)} lines</p>
            {#if pastedContent.downloadable}
              <div class="pasted-content-actions">
                <button type="button" class="pasted-content-action" onclick={copyPreviewText}>
                  {previewCopied ? 'Copied' : 'Copy'}
                </button>
                <button type="button" class="pasted-content-action" onclick={downloadPreviewText}>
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
            class="pasted-content-close"
            type="button"
            aria-label="Close pasted content"
            onclick={() => (pastedContent = null)}>×</button
          >
        </header>
        <pre class="pasted-content-text">{pastedContent.text}</pre>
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
    padding: 24px;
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
    width: min(520px, 100%);
    max-height: 100%;
    min-height: 0;
    box-sizing: border-box;
    padding: 14px;
    border: 1px solid rgba(0, 243, 255, 0.45);
    border-radius: 6px;
    background: rgba(1, 8, 16, 0.98);
    box-shadow: 0 0 18px rgba(0, 243, 255, 0.15);
  }

  .pasted-content-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 10px;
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
    font-size: 0.68rem;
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
  .pasted-content-action:focus-visible {
    border-color: #00f3ff;
    color: #00f3ff;
    outline: none;
  }

  .pasted-content-header .pasted-content-error {
    color: #ffb6b6;
  }

  .pasted-content-close {
    flex: 0 0 28px;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid rgba(0, 243, 255, 0.3);
    border-radius: 4px;
    background: transparent;
    color: #00f3ff;
    font-size: 1.2rem;
    line-height: 1;
    cursor: pointer;
  }

  .pasted-content-text {
    min-height: 0;
    margin: 0;
    overflow: auto;
    color: #c8eeff;
    font-family: 'SF Mono', 'Consolas', 'Courier New', Courier, monospace;
    font-size: 0.75rem;
    line-height: 1.5;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
    -webkit-user-select: text;
  }
</style>
