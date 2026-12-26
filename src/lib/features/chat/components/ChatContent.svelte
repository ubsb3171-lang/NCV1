<!-- src/lib/components/chat/ChatContent.svelte -->
<script lang="ts">
  import ChatFeed from './ChatFeed.svelte';
  import ChatInput from './ChatInput.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';

  let inputValue = $state('');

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
</script>

<div class="window-body">
  <ChatFeed messages={chatState.messages} isLoading={chatState.isLoading} />
  <ChatInput
    {inputValue}
    isLoading={chatState.isLoading}
    onSend={sendMessage}
    onInputChange={handleInputChange}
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
