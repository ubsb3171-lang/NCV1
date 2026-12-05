<script lang="ts">
  import { onMount } from 'svelte';
  import { getApiKey, saveApiKey, testApiKey } from '$lib/features/chat/services/geminiService';
  import { gestureStore } from '$lib/features/gesture/stores/gestureStore.svelte';
  import type { GestureClickConfig } from '$lib/features/gesture/config/gestureConfig';
  import Icon from '$lib/components/Icon.svelte';
  import VoiceTest from '$lib/features/voice/components/VoiceTest.svelte';

  type SettingsView = 'main' | 'keys' | 'gemini-api' | 'gesture' | 'voice';

  let currentView: SettingsView = $state('main');
  let apiKey = $state('');
  let hasExistingKey = $state(false);
  let connectionStatus = $state('');
  let isTestingConnection = $state(false);

  // Load existing key indicator on mount (we don't display the actual key)
  onMount(async () => {
    const existing = await getApiKey();
    if (existing) {
      hasExistingKey = true;
      // Show masked placeholder so user knows a key is set
      apiKey = '••••••••••••••••';
    }
  });

  async function handleSave() {
    // Don't re-save if user hasn't changed the masked placeholder
    if (apiKey === '••••••••••••••••') {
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
      // Mask the key in the input after saving
      apiKey = '••••••••••••••••';
    } else {
      connectionStatus = `✗ ${error ?? 'Invalid API Key. Please check and try again.'}`;
    }

    isTestingConnection = false;
    setTimeout(() => (connectionStatus = ''), 6000);
  }

  function handleApiKeyFocus() {
    // Clear the masked placeholder when user clicks to edit
    if (apiKey === '••••••••••••••••') {
      apiKey = '';
    }
  }

  function handleApiKeyBlur() {
    // Restore mask if user leaves without entering anything and key exists
    if (apiKey === '' && hasExistingKey) {
      apiKey = '••••••••••••••••';
    }
  }

  function toggleGesture() {
    if (gestureStore.isCameraActive) {
      gestureStore.stopGesture();
    } else {
      gestureStore.startGesture();
    }
  }

  function startActiveRegionCalibration() {
    gestureStore.startActiveRegionCalibration();
  }

  function captureActiveRegionCalibrationCorner() {
    gestureStore.captureActiveRegionCalibrationCorner();
  }

  type NumericClickSetting = Exclude<keyof GestureClickConfig, 'enabled'>;

  function updateClickNumber(key: NumericClickSetting, value: string) {
    const numericValue = Number(value);
    const minimum = key === 'minHoldMs' || key === 'cooldownMs' ? 0 : 1;
    if (!Number.isFinite(numericValue) || numericValue < minimum) return;

    const update: Partial<GestureClickConfig> = {};
    update[key] = numericValue;
    gestureStore.updateClickSettings(update);
  }

  function navigateTo(view: SettingsView) {
    currentView = view;
  }

  function goBack() {
    if (currentView === 'gemini-api') {
      currentView = 'keys';
    } else if (currentView === 'keys' || currentView === 'gesture' || currentView === 'voice') {
      currentView = 'main';
    }
  }

  const isGestureEnabled = $derived(gestureStore.isCameraActive);
  const statusIsSuccess = $derived(connectionStatus.startsWith('✓'));
  const statusIsError = $derived(connectionStatus.startsWith('✗'));
</script>

<div class="settings-content">
  {#if currentView !== 'main'}
    <button class="back-button gesture-hoverable" onclick={goBack}>
      <Icon name="arrow-left" />
      Back
    </button>
  {/if}

  {#if currentView === 'main'}
    <div class="menu-list">
      <button class="menu-item gesture-hoverable" onclick={() => navigateTo('keys')}>
        <span>Keys</span>
        <Icon name="chevron-right" />
      </button>
      <button class="menu-item gesture-hoverable" onclick={() => navigateTo('gesture')}>
        <span>Gesture Control</span>
        <Icon name="chevron-right" />
      </button>
      <button class="menu-item gesture-hoverable" onclick={() => navigateTo('voice')}>
        <span>Voice test</span>
        <Icon name="chevron-right" />
      </button>
    </div>
  {:else if currentView === 'keys'}
    <div class="menu-list">
      <button class="menu-item gesture-hoverable" onclick={() => navigateTo('gemini-api')}>
        <span>Gemini API Key</span>
        <div class="key-status-row">
          {#if hasExistingKey}
            <span class="key-badge set">SET</span>
          {:else}
            <span class="key-badge unset">NOT SET</span>
          {/if}
          <Icon name="chevron-right" />
        </div>
      </button>
    </div>
  {:else if currentView === 'gemini-api'}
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
  {:else if currentView === 'voice'}
    <div class="voice-view">
      <VoiceTest />
    </div>
  {:else if currentView === 'gesture'}
    <div class="setting-section">
      <div class="toggle-group">
        <label for="gesture-toggle">Enable Gesture Engine</label>
        <button
          id="gesture-toggle"
          class="toggle-switch gesture-hoverable {isGestureEnabled ? 'active' : ''}"
          onclick={toggleGesture}
          aria-pressed={isGestureEnabled}
          aria-label="Enable Gesture Engine"
        >
          <span class="toggle-knob"></span>
        </button>
      </div>
      <p class="description">Use hand gestures to control the interface. Requires camera access.</p>
      <div class="calibration-group">
        <div>
          <strong>Camera movement area</strong>
          <p class="description">
            Current margins: {Math.round(gestureStore.activeRegion.left * 100)}% left,
            {Math.round(gestureStore.activeRegion.right * 100)}% right,
            {Math.round(gestureStore.activeRegion.top * 100)}% top,
            {Math.round(gestureStore.activeRegion.bottom * 100)}% bottom.
          </p>
        </div>
        <button
          class="calibration-btn gesture-hoverable"
          disabled={!isGestureEnabled}
          onclick={startActiveRegionCalibration}
        >
          Calibrate four corners
        </button>
        {#if gestureStore.activeRegionCalibrationCorner}
          <p class="description">
            Move the palm to the {gestureStore.activeRegionCalibrationCorner} corner and hold it steady.
          </p>
          <button
            class="calibration-btn gesture-hoverable"
            disabled={!isGestureEnabled || !gestureStore.isHandDetected}
            onclick={captureActiveRegionCalibrationCorner}
          >
            Capture {gestureStore.activeRegionCalibrationCorner}
          </button>
        {/if}
        {#if gestureStore.activeRegionCalibrationMessage}
          <p class="calibration-message">{gestureStore.activeRegionCalibrationMessage}</p>
        {/if}
      </div>
      <div class="toggle-group">
        <label for="gesture-click-toggle">Enable pinch clicks</label>
        <button
          id="gesture-click-toggle"
          class="toggle-switch gesture-hoverable {gestureStore.clickSettings.enabled ? 'active' : ''}"
          onclick={() =>
            gestureStore.updateClickSettings({
              enabled: !gestureStore.clickSettings.enabled,
            })}
          aria-pressed={gestureStore.clickSettings.enabled}
          aria-label="Enable pinch clicks"
        >
          <span class="toggle-knob"></span>
        </button>
      </div>
      <div class="toggle-group">
        <label for="gesture-magnet-toggle">Magnetic cursor (snap to buttons)</label>
        <button
          id="gesture-magnet-toggle"
          class="toggle-switch gesture-hoverable {gestureStore.magnetEnabled ? 'active' : ''}"
          onclick={() => gestureStore.toggleMagnetEnabled()}
          aria-pressed={gestureStore.magnetEnabled}
          aria-label="Magnetic cursor"
        >
          <span class="toggle-knob"></span>
        </button>
      </div>
      <p class="description">When enabled, the hand cursor snaps to nearby buttons and highlights them. Click with thumb + middle finger.</p>
      <label class="number-setting">
        Minimum pinch hold (ms)
        <input
          type="number"
          min="0"
          step="10"
          value={gestureStore.clickSettings.minHoldMs}
          onchange={(event) => updateClickNumber('minHoldMs', event.currentTarget.value)}
        />
      </label>
      <label class="number-setting">
        Click cooldown (ms)
        <input
          type="number"
          min="0"
          step="50"
          value={gestureStore.clickSettings.cooldownMs}
          onchange={(event) => updateClickNumber('cooldownMs', event.currentTarget.value)}
        />
      </label>
      <label class="number-setting">
        Cursor stability radius (px)
        <input
          type="number"
          min="1"
          step="1"
          value={gestureStore.clickSettings.stabilityRadiusPx}
          onchange={(event) => updateClickNumber('stabilityRadiusPx', event.currentTarget.value)}
        />
      </label>
      <label class="number-setting">
        Cursor stability window (ms)
        <input
          type="number"
          min="1"
          step="10"
          value={gestureStore.clickSettings.stabilityWindowMs}
          onchange={(event) => updateClickNumber('stabilityWindowMs', event.currentTarget.value)}
        />
      </label>
      <label class="number-setting">
        Maximum click speed (px/s)
        <input
          type="number"
          min="1"
          step="50"
          value={gestureStore.clickSettings.maxClickSpeedPxPerSec}
          onchange={(event) =>
            updateClickNumber('maxClickSpeedPxPerSec', event.currentTarget.value)}
        />
      </label>
    </div>
  {/if}
</div>

<style>
  .settings-content {
    padding: 20px;
    display: flex;
    flex-direction: column;
    gap: 20px;
    color: #e0e0e0;
    position: relative;
    height: 100%;
    user-select: none;
    -webkit-user-select: none;
  }

  .voice-view {
    margin-top: 40px;
  }

  .back-button {
    position: absolute;
    top: 15px;
    left: 15px;
    background: none;
    border: none;
    color: #00f3ff;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 0.9rem;
    z-index: 1;
  }
  :global(html:not([data-pointer-source='gesture'])) .back-button:hover,
  .back-button:global([data-gesture-hover]) {
    text-decoration: underline;
  }

  .menu-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 40px;
  }

  .menu-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 15px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(0, 243, 255, 0.2);
    border-radius: 5px;
    color: #e0e0e0;
    cursor: pointer;
    transition:
      background-color 0.2s,
      border-color 0.2s;
    width: 100%;
    text-align: left;
    font-size: 1rem;
  }

  :global(html:not([data-pointer-source='gesture'])) .menu-item:hover,
  .menu-item:global([data-gesture-hover]) {
    background: rgba(0, 243, 255, 0.1);
    border-color: rgba(0, 243, 255, 0.5);
  }

  .key-status-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .key-badge {
    font-size: 0.65rem;
    font-weight: bold;
    letter-spacing: 1px;
    padding: 2px 6px;
    border-radius: 3px;
  }
  .key-badge.set {
    background: rgba(0, 243, 255, 0.1);
    border: 1px solid rgba(0, 243, 255, 0.4);
    color: #00f3ff;
  }
  .key-badge.unset {
    background: rgba(255, 170, 0, 0.1);
    border: 1px solid rgba(255, 170, 0, 0.4);
    color: #ffaa00;
  }

  .setting-section {
    display: flex;
    flex-direction: column;
    gap: 15px;
    margin-top: 40px;
  }

  .section-header {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .section-hint {
    font-size: 0.72rem;
    color: rgba(0, 243, 255, 0.5);
    margin: 0;
    line-height: 1.4;
  }

  .input-group {
    display: flex;
    gap: 10px;
  }

  .input-group input {
    flex-grow: 1;
    padding: 10px;
    background: rgba(0, 0, 0, 0.5);
    border: 1px solid rgba(0, 243, 255, 0.3);
    color: #e0e0e0;
    border-radius: 4px;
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
    color: #00f3ff;
    border-radius: 4px;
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
    font-size: 0.8rem;
    margin: 0;
    padding: 6px 10px;
    border-radius: 4px;
    border-left: 3px solid;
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

  .toggle-group {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 15px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(0, 243, 255, 0.2);
    border-radius: 5px;
  }

  .description {
    font-size: 0.78rem;
    color: rgba(224, 224, 224, 0.6);
    margin: 0;
    line-height: 1.5;
  }

  .calibration-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border: 1px solid rgba(0, 243, 255, 0.2);
    border-radius: 5px;
  }

  .calibration-group strong {
    font-size: 0.8rem;
  }

  .calibration-btn {
    align-self: flex-start;
    padding: 7px 10px;
    background: transparent;
    border: 1px solid rgba(0, 243, 255, 0.4);
    color: #00f3ff;
    border-radius: 4px;
    cursor: pointer;
    font-family: inherit;
    font-size: 0.76rem;
  }

  :global(html:not([data-pointer-source='gesture'])) .calibration-btn:hover:not(:disabled),
  .calibration-btn:global([data-gesture-hover]):not(:disabled) {
    background: rgba(0, 243, 255, 0.1);
  }

  .calibration-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .calibration-message {
    margin: 0;
    color: rgba(0, 243, 255, 0.75);
    font-size: 0.72rem;
  }

  .number-setting {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    font-size: 0.78rem;
  }

  .number-setting input {
    width: 90px;
    padding: 6px;
    background: rgba(0, 0, 0, 0.5);
    border: 1px solid rgba(0, 243, 255, 0.3);
    color: #e0e0e0;
    border-radius: 4px;
    font-family: inherit;
  }
</style>
