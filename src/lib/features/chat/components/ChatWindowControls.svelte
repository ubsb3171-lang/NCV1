<!-- src/lib/components/chat/ChatWindowControls.svelte -->
<script lang="ts">
  let { isMaximized, isMinimized, onToggleMinimize, onToggleMaximize, onClose } = $props<{
    isMaximized: boolean;
    isMinimized: boolean;
    onToggleMinimize: () => void;
    onToggleMaximize: () => void;
    onClose: () => void;
  }>();
</script>

<!-- Controls removed per request -->
