<script lang="ts">
  let {
    myLive,
    myTranscript,
    novaText,
    onFullTranscript,
  }: {
    myLive: string;
    myTranscript: string;
    novaText: string;
    onFullTranscript: () => void;
  } = $props();

  const myText = $derived(myLive.trim() || myTranscript.trim());
</script>

<div class="caption-exchange">
  <div class="exchange-line user-line">
    <span>သင်</span>
    <p>{myText || '…'}</p>
  </div>
  <div class="exchange-line nova-line">
    <span>NOVA</span>
    <p>{novaText || '…'}</p>
  </div>
  <button class="transcript-button gesture-hoverable" type="button" onclick={onFullTranscript}>
    မှတ်တမ်းအပြည့်
  </button>
</div>

<style>
  .caption-exchange {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    max-width: 100%;
  }
  .exchange-line {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border-inline-start: 2px solid rgba(0, 243, 255, 0.45);
    background: rgba(0, 243, 255, 0.045);
  }
  .exchange-line.nova-line {
    border-inline-start-color: rgba(164, 255, 207, 0.62);
    background: rgba(164, 255, 207, 0.045);
  }
  .exchange-line span {
    color: rgba(0, 243, 255, 0.7);
    font-size: 0.68rem;
  }
  .nova-line span {
    color: rgba(164, 255, 207, 0.72);
  }
  .exchange-line p {
    display: -webkit-box;
    margin: 4px 0 0;
    overflow: hidden;
    color: #d7fbff;
    font-size: 0.82rem;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  .transcript-button {
    align-self: center;
    padding: 6px 12px;
    border: 1px solid rgba(0, 243, 255, 0.35);
    border-radius: 6px;
    background: rgba(0, 243, 255, 0.06);
    color: #00f3ff;
    font: inherit;
    font-size: 0.76rem;
    cursor: pointer;
  }
</style>
