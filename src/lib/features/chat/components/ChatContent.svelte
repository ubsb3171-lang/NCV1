<!-- src/lib/components/chat/ChatContent.svelte -->
<script lang="ts">
  import ChatFeed from './ChatFeed.svelte';
  import ChatInput from './ChatInput.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';

  let inputValue = $state('');

  function sendMessage() {
    if (!inputValue.trim() || chatState.isLoading) return;
    chatState.sendMessage(inputValue);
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
    padding: 12px;
    gap: 10px;
    overflow: hidden;
  }
</style>
