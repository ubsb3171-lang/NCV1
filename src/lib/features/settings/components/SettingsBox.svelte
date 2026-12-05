<script lang="ts">
  import ChatWindow from '$lib/features/chat/components/ChatWindow.svelte';
  import SettingsContent from './SettingsContent.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
</script>

<ChatWindow
  title="SETTINGS"
  isVisible={uiState.isSettingsOpen}
  onClose={() => uiState.toggleSettings()}
>
  <SettingsContent />
</ChatWindow>
