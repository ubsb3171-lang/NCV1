<script lang="ts">
  import ChatWindow from './ChatWindow.svelte';
  import ChatContent from './ChatContent.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
</script>

{#snippet backContent()}
  <button class="memory-button gesture-hoverable" type="button">Memory</button>
{/snippet}

<ChatWindow
  title="CHAT"
  isVisible={uiState.isChatOpen}
  onClose={() => uiState.toggleChat()}
  back={backContent}
>
  <ChatContent />
</ChatWindow>
