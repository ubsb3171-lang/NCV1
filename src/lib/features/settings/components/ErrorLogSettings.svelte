<script lang="ts">
  let copying = $state(false);
  let status = $state('');

  async function copyRecentLogs() {
    if (copying) return;
    copying = true;
    status = '';

    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const lines = await invoke<string[]>('get_recent_error_logs');
      await navigator.clipboard.writeText(lines.join('\n'));
      status = lines.length ? `${lines.length} log lines copied.` : 'No recent error logs.';
    } catch {
      status = 'Log ကူးယူမရပါ။ ပြန်ကြိုးစားပါ။';
    } finally {
      copying = false;
    }
  }
</script>

<section class="error-log-settings" aria-label="Local error log">
  <button
    type="button"
    class="copy-log-btn gesture-hoverable"
    disabled={copying}
    onclick={copyRecentLogs}
  >
    {copying ? 'ကူးယူနေသည်…' : 'Log ကူးယူမည်'}
  </button>
  {#if status}
    <p role="status">{status}</p>
  {/if}
</section>

<style>
  .error-log-settings {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .copy-log-btn {
    align-self: flex-start;
    padding: 8px 12px;
    border: 1px solid rgba(0, 243, 255, 0.28);
    border-radius: 4px;
    background: transparent;
    color: rgba(215, 251, 255, 0.72);
    font: inherit;
    font-size: 0.76rem;
    cursor: pointer;
  }

  .copy-log-btn:disabled {
    opacity: 0.55;
    cursor: wait;
  }

  .error-log-settings p {
    margin: 0;
    color: rgba(215, 251, 255, 0.58);
    font-size: 0.72rem;
  }
</style>
