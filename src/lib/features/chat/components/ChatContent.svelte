<!-- src/lib/components/chat/ChatContent.svelte -->
<script lang="ts">
  import { tick } from 'svelte';
  import ChatFeed from './ChatFeed.svelte';
  import ChatInput from './ChatInput.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';

  let inputValue = $state('');
  let wasLoading = false;

  function sendMessage(pastedText: string | null) {
    if (chatState.isLoading) return;
    const message = [inputValue.trim(), pastedText?.trim() ? pastedText : '']
      .filter(Boolean)
      .join('\n\n');
    if (!message) return;
    chatState.sendMessage(message);
    inputValue = '';
  }

  function handleInputChange(value: string) {
    inputValue = value;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !chatState.isLoading) return;
    event.preventDefault();
    chatState.stopGeneration();
  }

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
        const textarea = document.querySelector<HTMLTextAreaElement>(
          '.window-body textarea:not(.compact-mirror)',
        );
        if (focusIsInChat && lastMessage?.status !== 'stopped') textarea?.focus();
      });
    } else {
      wasLoading = loading;
    }
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="window-body" onkeydown={handleKeydown}>
  <ChatFeed messages={chatState.messages} isLoading={chatState.isLoading} />
  <ChatInput
    {inputValue}
    isLoading={chatState.isLoading}
    onSend={sendMessage}
    onInputChange={handleInputChange}
    onStop={() => chatState.stopGeneration()}
  />
</div>

<style>
  .window-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-width: 100%;
    padding: 12px;
    gap: 10px;
    overflow: hidden;
  }
</style>
