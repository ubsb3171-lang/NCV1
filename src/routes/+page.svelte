<script lang="ts">
  import CenterHub from '$lib/features/dock/components/CenterHub.svelte';
  import ChatBox from '$lib/features/chat/components/ChatBox.svelte';
  import SettingsBox from '$lib/features/settings/components/SettingsBox.svelte';
  import VoiceCall from '$lib/features/voice/components/VoiceCall.svelte';
  import { chatState } from '$lib/features/chat/stores/chatStore.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
  import type { MenuItem } from '$lib/types';

  const menuItems = $state<MenuItem[]>([
    { id: 'action-1', label: '1' },
    { id: 'action-2', label: '2' },
    { id: 'action-3', label: '3' },
    { id: 'action-4', label: '4' },
  ]);

  function onSubMenuItemActivate(item: MenuItem) {
    if (!uiState.isChatOpen) uiState.toggleChat();
    chatState.addSystemMessage(`Action ${item.label} is ready for backend integration.`);
  }
</script>

<CenterHub {menuItems} {onSubMenuItemActivate} />
<ChatBox />
<SettingsBox />
<VoiceCall />
