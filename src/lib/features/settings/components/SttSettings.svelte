<script lang="ts">
  import { voiceSettings, type SttMode } from '../stores/voiceSettingsStore.svelte';
  import { liveStt } from '$lib/features/voice/services/liveStt';

  const OPTIONS: { mode: SttMode; label: string }[] = [
    { mode: 'live', label: 'Live' },
    { mode: 'cloud', label: 'Cloud' },
    { mode: 'local', label: 'Local' },
  ];

  let testingLive = $state(false);
  let liveTestResult = $state('');

  async function testLiveStt() {
    if (testingLive) return;
    testingLive = true;
    liveTestResult = 'မိုက်ခရိုဖုန်းမှ ၄ စက္ကန့် အသံဖမ်းနေသည်…';
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let processor: ScriptProcessorNode | null = null;
    let silentGain: GainNode | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('ဤစက်တွင် မိုက်ခရိုဖုန်း အသုံးမပြုနိုင်ပါ။');
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 16_000,
        },
      });
      context = new AudioContext({ sampleRate: 16_000 });
      await context.resume();
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(4096, 1, 1);
      silentGain = context.createGain();
      silentGain.gain.value = 0;
      const chunks: Float32Array[] = [];
      processor.onaudioprocess = (event) => {
        chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(context.destination);
      await new Promise((resolve) => setTimeout(resolve, 4000));

      const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
      const pcm = new Float32Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        pcm.set(chunk, offset);
        offset += chunk.length;
      }
      processor.onaudioprocess = null;
      const sampleRate = context.sampleRate;
      const result = await liveStt.transcribe(pcm, sampleRate);
      const interim = result.firstInterimMs === undefined ? 'မရရှိ' : `${result.firstInterimMs} ms`;
      liveTestResult =
        `ချိတ်ဆက် ${result.connectMs} ms · ပထမ interim ${interim} · ` +
        `final ${result.finalMs} ms · ${result.text || 'စာသားမရရှိပါ'}`;
    } catch (error) {
      liveTestResult = `Live စမ်းသပ်မှု မအောင်မြင်ပါ: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (processor) {
        processor.onaudioprocess = null;
        processor.disconnect();
      }
      source?.disconnect();
      silentGain?.disconnect();
      stream?.getTracks().forEach((track) => track.stop());
      if (context && context.state !== 'closed') await context.close();
      testingLive = false;
    }
  }
</script>

<div class="setting-section">
  <div class="section-header">
    <span class="section-title">Speech-to-text</span>
    <p class="section-hint">Choose where your voice is turned into text during a phone call.</p>
  </div>

  <div class="toggle-group" role="group" aria-label="Speech-to-text source">
    {#each OPTIONS as option (option.mode)}
      <button
        class="toggle-btn gesture-hoverable"
        class:active={voiceSettings.sttMode === option.mode}
        type="button"
        aria-pressed={voiceSettings.sttMode === option.mode}
        onclick={() => voiceSettings.setSttMode(option.mode)}
      >
        {option.label}
      </button>
    {/each}
  </div>

  <label class="cloud-toggle">
    <input
      type="checkbox"
      checked={voiceSettings.allowCloudStt}
      onchange={(event) => voiceSettings.setAllowCloudStt(event.currentTarget.checked)}
    />
    <span>Cloud STT အသုံးပြုခွင့်</span>
  </label>

  {#if voiceSettings.sttMode === 'live'}
    <p class="mode-note">
      ရွေးထားသော provider ကို အရင်စမ်းပြီး မရပါက ကျန် provider များကို ဆက်စမ်းမည်။ Cloud STT
      ပိတ်ထားလျှင် Local သာ သုံးမည်။ Cloud ဖွင့်ထားပါက အသံကို Google သို့ ပို့မည်။
    </p>
    <button class="test-button" type="button" disabled={testingLive} onclick={testLiveStt}>
      {testingLive ? 'Live စမ်းသပ်နေသည်…' : 'Live မိုက်ခရိုဖုန်း စမ်းရန်'}
    </button>
    {#if liveTestResult}
      <p class="test-result" role="status">{liveTestResult}</p>
    {/if}
  {:else if voiceSettings.sttMode === 'local'}
    <p class="mode-note">
      Local (moe_stt_r1) ကို အရင်စမ်းပြီး မရပါက ကျန် provider များကို ဆက်စမ်းမည်။ Cloud STT
      ပိတ်ထားလျှင် Local သာ သုံးမည်။ Cloud ဖွင့်ထားပါက အသံကို Google သို့ ပို့မည်။
    </p>
  {:else}
    <p class="mode-note">
      Cloud ကို ဦးစားပေးစမ်းပြီး မရပါက ကျန် provider များကို ဆက်စမ်းမည်။ Cloud STT ပိတ်ထားလျှင်
      Local သာ သုံးမည်။ အသံကို Google သို့ ပို့မည်။
    </p>
  {/if}
</div>

<style>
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

  .section-title {
    font-size: 0.9rem;
  }

  .section-hint {
    margin: 0;
    color: rgba(0, 243, 255, 0.5);
    font-size: 0.72rem;
    line-height: 1.4;
  }

  .toggle-group {
    display: flex;
    gap: 10px;
  }

  .toggle-btn {
    flex: 1;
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
    transition: all 0.2s;
  }

  :global(html:not([data-pointer-source='gesture'])) .toggle-btn:hover:not(.active),
  .toggle-btn:global([data-gesture-hover]):not(.active) {
    background: rgba(0, 243, 255, 0.1);
  }

  .toggle-btn.active {
    background: rgba(0, 243, 255, 0.2);
    border-color: #00f3ff;
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.3);
  }

  .cloud-toggle {
    display: flex;
    align-items: center;
    gap: 10px;
    color: #00f3ff;
    font-size: 0.8rem;
    cursor: pointer;
  }

  .cloud-toggle input {
    width: 18px;
    height: 18px;
    accent-color: #00f3ff;
  }

  .mode-note {
    margin: 0;
    padding: 6px 10px;
    border-left: 3px solid rgba(0, 243, 255, 0.5);
    border-radius: 4px;
    background: rgba(0, 243, 255, 0.05);
    color: #7df9ff;
    font-size: 0.78rem;
    line-height: 1.5;
  }

  .test-button {
    padding: 9px 12px;
    border: 1px solid rgba(0, 243, 255, 0.4);
    border-radius: 4px;
    background: rgba(0, 243, 255, 0.08);
    color: #7df9ff;
    cursor: pointer;
    font: inherit;
    font-size: 0.78rem;
  }

  .test-button:disabled {
    cursor: wait;
    opacity: 0.6;
  }

  .test-result {
    margin: 0;
    color: #d7fbff;
    font-size: 0.75rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
</style>
