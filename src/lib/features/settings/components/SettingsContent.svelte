<script lang="ts">
  import KeysSettings from './KeysSettings.svelte';
  import SettingsMenu, { type SettingsMenuItem } from './SettingsMenu.svelte';
  import SpeakerIdSettings from './SpeakerIdSettings.svelte';
  import SttSettings from './SttSettings.svelte';
  import VadSettings from './VadSettings.svelte';
  import ErrorLogSettings from './ErrorLogSettings.svelte';

  type View =
    'root' | 'keys' | 'phone' | 'phone-stt' | 'phone-tts' | 'phone-model' | 'phone-speaker';

  const PARENT: Record<Exclude<View, 'root'>, View> = {
    keys: 'root',
    phone: 'root',
    'phone-stt': 'phone',
    'phone-tts': 'phone',
    'phone-model': 'phone',
    'phone-speaker': 'phone',
  };

  const TITLES: Record<Exclude<View, 'root'>, string> = {
    keys: 'Keys',
    phone: 'Phone',
    'phone-stt': 'STT',
    'phone-tts': 'TTS',
    'phone-model': 'Model',
    'phone-speaker': 'Speaker ID',
  };

  const ROOT_ITEMS: SettingsMenuItem[] = [
    { id: 'keys', label: 'Keys', hint: 'API keys' },
    { id: 'phone', label: 'Phone', hint: 'STT, TTS and model' },
  ];

  const PHONE_ITEMS: SettingsMenuItem[] = [
    { id: 'phone-stt', label: 'STT', hint: 'Speech to text' },
    { id: 'phone-tts', label: 'TTS', hint: 'Text to speech' },
    { id: 'phone-model', label: 'Model', hint: 'Reply model' },
    { id: 'phone-speaker', label: 'Speaker ID', hint: 'Owner voice' },
  ];

  let view = $state<View>('root');
  let contentEl = $state<HTMLDivElement | null>(null);

  function goBack() {
    if (view !== 'root') view = PARENT[view];
  }

  function select(id: string) {
    view = id as View;
  }

  function handleWheel(event: WheelEvent) {
    if (!contentEl) return;
    event.stopPropagation();
    const delta =
      event.deltaMode === 1
        ? event.deltaY * 20
        : event.deltaMode === 2
          ? event.deltaY * contentEl.clientHeight
          : event.deltaY;
    contentEl.scrollTop += delta;
  }
</script>

<div class="settings-content" bind:this={contentEl} onwheel={handleWheel}>
  {#if view !== 'root'}
    <header class="view-header">
      <button class="back-btn gesture-hoverable" type="button" aria-label="Back" onclick={goBack}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19 12H5M11 6l-6 6 6 6" />
        </svg>
      </button>
      <h2>{TITLES[view]}</h2>
    </header>
  {/if}

  {#if view === 'root'}
    <SettingsMenu items={ROOT_ITEMS} onSelect={select} />
    <ErrorLogSettings />
  {:else if view === 'keys'}
    <KeysSettings />
  {:else if view === 'phone'}
    <SettingsMenu items={PHONE_ITEMS} onSelect={select} />
  {:else if view === 'phone-stt'}
    <SttSettings />
    <VadSettings />
  {:else if view === 'phone-tts'}
    <p class="info">
      Voice: Moe TTS (B_e20), running on this computer. More options are coming soon.
    </p>
  {:else if view === 'phone-model'}
    <p class="info">
      Replies come from Gemini, using your own API key. Model choice is not configurable yet.
    </p>
  {:else if view === 'phone-speaker'}
    <SpeakerIdSettings />
  {/if}
</div>

<style>
  .settings-content {
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 20px;
    color: #e0e0e0;
    overflow-y: auto;
    overscroll-behavior: contain;
    user-select: none;
    -webkit-user-select: none;
  }

  .view-header {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .view-header h2 {
    margin: 0;
    color: #00f3ff;
    font-size: 0.95rem;
    letter-spacing: 1px;
  }

  .back-btn {
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    padding: 0;
    background: transparent;
    border: 1px solid rgba(0, 243, 255, 0.4);
    border-radius: 4px;
    cursor: pointer;
    transition: all 0.2s;
  }

  .back-btn svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: #00f3ff;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  :global(html:not([data-pointer-source='gesture'])) .back-btn:hover,
  .back-btn:global([data-gesture-hover]) {
    background: rgba(0, 243, 255, 0.1);
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.3);
  }

  .info {
    margin: 0;
    padding: 6px 10px;
    border-left: 3px solid rgba(0, 243, 255, 0.5);
    border-radius: 4px;
    background: rgba(0, 243, 255, 0.05);
    color: #7df9ff;
    font-size: 0.8rem;
    line-height: 1.5;
  }
</style>
