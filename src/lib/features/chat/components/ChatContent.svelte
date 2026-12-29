<!-- src/lib/components/chat/ChatContent.svelte -->
<script lang="ts">
  import { tick } from 'svelte';
  import ChatFeed from './ChatFeed.svelte';
  import ChatInput from './ChatInput.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';

  let inputValue = $state('');
  let wasLoading = false;
  let pastedContent = $state<string | null>(null);
  let contentEl = $state<HTMLDivElement | null>(null);
  let previewCloseButton = $state<HTMLButtonElement | null>(null);

  function sendMessage(typedText: string, pastedTexts: string[]) {
    if (chatState.isLoading) return;
    if (!typedText.trim() && !pastedTexts.some((text) => text.trim())) return;
    chatState.sendMessage(typedText, pastedTexts);
    inputValue = '';
  }

  function handleInputChange(value: string) {
    inputValue = value;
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

  $effect(() => {
    const loading = chatState.isLoading;
    if (wasLoading && !loading) {
      wasLoading = false;
      void tick().then(() => {
        const activeElement = document.activeElement;
        const lastMessage = chatState.messages[chatState.messages.length - 1];
        const focusIsInChat =
          activeElement === document.body ||
          (activeElement instanceof HTMLElement && activeElement.closest('.window-body') !== null);
        const textarea = contentEl?.querySelector<HTMLTextAreaElement>(
          'textarea:not(.compact-mirror)',
        );
        if (focusIsInChat && lastMessage?.status !== 'stopped') textarea?.focus();
      });
    } else {
      wasLoading = loading;
    }
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={contentEl} class="window-body" onkeydown={handleKeydown}>
  <ChatFeed
    messages={chatState.messages}
    isLoading={chatState.isLoading}
    onOpenPaste={(text) => (pastedContent = text)}
  />
  <ChatInput
    {inputValue}
    isLoading={chatState.isLoading}
    onSend={sendMessage}
    onInputChange={handleInputChange}
    onStop={() => chatState.stopGeneration()}
    onOpenPaste={(text) => (pastedContent = text)}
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
            <h2 id="pasted-content-title">Pasted content</h2>
            <p>{getSizeLabel(pastedContent)} · {getLineCount(pastedContent)} lines</p>
          </div>
          <button
            bind:this={previewCloseButton}
            class="pasted-content-close"
            type="button"
            aria-label="Close pasted content"
            onclick={() => (pastedContent = null)}>×</button
          >
        </header>
        <pre class="pasted-content-text">{pastedContent}</pre>
      </dialog>
    </div>
  {/if}
</div>

<style>
  .window-body {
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
