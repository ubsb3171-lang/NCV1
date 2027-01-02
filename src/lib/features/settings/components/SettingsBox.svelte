<script lang="ts">
  import ChatWindow from '$lib/features/chat/components/ChatWindow.svelte';
  import SettingsContent from './SettingsContent.svelte';
  import { uiState } from '$lib/stores/uiStore.svelte';
</script>

{#snippet backContent()}
  <p class="settings-back-placeholder">
    Nova သည် စာနဲ့ အသံနဲ့ ပြောဆိုနိုင်သော desktop assistant ဖြစ်ပါသည်။ ဒီနေရာသည် ယာယီစာသား
    ဖြစ်ပါသည်။
  </p>
{/snippet}

<ChatWindow
  title="SETTINGS"
  isVisible={uiState.isSettingsOpen}
  onClose={() => uiState.toggleSettings()}
  back={backContent}
>
  <SettingsContent />
</ChatWindow>
