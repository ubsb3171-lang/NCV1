<script lang="ts">
  import ChatWindow from './ChatWindow.svelte';
  import ChatContent from './ChatContent.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
</script>

<ChatWindow title="CHAT" isVisible={uiState.isChatOpen} onClose={() => uiState.toggleChat()}>
  <ChatContent />
</ChatWindow>
