<script lang="ts">
  import { onMount } from 'svelte';
  import { getApiKey, saveApiKey, testApiKey } from '$lib/features/chat/services/geminiService';

  const MASKED_API_KEY = '••••••••••••••••';

  let apiKey = $state('');
  let hasExistingKey = $state(false);
  let connectionStatus = $state('');
  let isTestingConnection = $state(false);

  onMount(async () => {
    const existing = await getApiKey();
    if (existing) {
      hasExistingKey = true;
      apiKey = MASKED_API_KEY;
    }
  });

  async function handleSave() {
    if (apiKey === MASKED_API_KEY) {
      connectionStatus = 'No changes made.';
      setTimeout(() => (connectionStatus = ''), 3000);
      return;
    }

    if (!apiKey.trim()) {
      connectionStatus = '✗ Please enter an API key.';
      setTimeout(() => (connectionStatus = ''), 4000);
      return;
    }

    isTestingConnection = true;
    connectionStatus = 'Connecting...';

    const { valid, error } = await testApiKey(apiKey);
    if (valid) {
      await saveApiKey(apiKey.trim());
      hasExistingKey = true;
      connectionStatus = '✓ Connected & saved securely';
      apiKey = MASKED_API_KEY;
    } else {
      connectionStatus = `✗ ${error ?? 'Invalid API Key. Please check and try again.'}`;
    }

    isTestingConnection = false;
    setTimeout(() => (connectionStatus = ''), 6000);
  }

  function handleApiKeyFocus() {
    if (apiKey === MASKED_API_KEY) apiKey = '';
  }

  function handleApiKeyBlur() {
    if (apiKey === '' && hasExistingKey) apiKey = MASKED_API_KEY;
  }

  const statusIsSuccess = $derived(connectionStatus.startsWith('✓'));
  const statusIsError = $derived(connectionStatus.startsWith('✗'));
</script>

<div class="settings-content">
  <div class="setting-section">
    <div class="section-header">
      <label for="api-key-input">Gemini API Key</label>
      <p class="section-hint">
        Stored securely in your OS keychain — never in the app or localStorage.
      </p>
    </div>
    <div class="input-group">
      <input
        id="api-key-input"
        type="password"
        bind:value={apiKey}
        onfocus={handleApiKeyFocus}
        onblur={handleApiKeyBlur}
        placeholder="Paste your Gemini API Key"
        disabled={isTestingConnection}
        autocomplete="off"
      />
      <button
        class="save-btn gesture-hoverable"
        onclick={handleSave}
        disabled={isTestingConnection}
      >
        {isTestingConnection ? 'Saving...' : 'Save Key'}
      </button>
    </div>
    {#if connectionStatus}
      <p class="status-message" class:success={statusIsSuccess} class:error={statusIsError}>
        {connectionStatus}
      </p>
    {/if}
  </div>
</div>

<style>
  .settings-content {
    height: 100%;
    padding: 20px;
    color: #e0e0e0;
    user-select: none;
    -webkit-user-select: none;
  }

  .setting-section {
    display: flex;
    flex-direction: column;
    gap: 15px;
  }

  .section-header {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .section-hint {
    margin: 0;
    color: rgba(0, 243, 255, 0.5);
    font-size: 0.72rem;
    line-height: 1.4;
  }

  .input-group {
    display: flex;
    gap: 10px;
  }

  .input-group input {
    min-width: 0;
    flex-grow: 1;
    padding: 10px;
    background: rgba(0, 0, 0, 0.5);
    border: 1px solid rgba(0, 243, 255, 0.3);
    border-radius: 4px;
    color: #e0e0e0;
    font-family: inherit;
    font-size: 0.85rem;
    transition: border-color 0.2s;
  }

  .input-group input:focus {
    outline: none;
    border-color: #00f3ff;
    box-shadow: 0 0 8px rgba(0, 243, 255, 0.15) inset;
  }

  .save-btn {
    padding: 10px 16px;
    background: transparent;
    border: 1px solid rgba(0, 243, 255, 0.4);
    border-radius: 4px;
    color: #00f3ff;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.8rem;
    font-weight: bold;
    letter-spacing: 1px;
    white-space: nowrap;
    transition: all 0.2s;
  }

  :global(html:not([data-pointer-source='gesture'])) .save-btn:hover:not(:disabled),
  .save-btn:global([data-gesture-hover]):not(:disabled) {
    background: rgba(0, 243, 255, 0.1);
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.3);
  }

  .save-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .status-message {
    margin: 0;
    padding: 6px 10px;
    border-left: 3px solid;
    border-radius: 4px;
    font-size: 0.8rem;
  }

  .status-message.success {
    color: #7df9ff;
    border-color: rgba(0, 243, 255, 0.5);
    background: rgba(0, 243, 255, 0.05);
  }

  .status-message.error {
    color: #ff6b6b;
    border-color: rgba(255, 100, 100, 0.5);
    background: rgba(255, 100, 100, 0.05);
  }

  .status-message:not(.success):not(.error) {
    color: #ffaa00;
    border-color: rgba(255, 170, 0, 0.5);
    background: rgba(255, 170, 0, 0.05);
  }
</style>
