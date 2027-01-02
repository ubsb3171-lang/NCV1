<script lang="ts">
  import type { ConversationTurn } from '$lib/features/chat/services/geminiService';

  let {
    messages,
    phase,
    liveInterim,
    onBack,
  }: {
    messages: Array<ConversationTurn & { interrupted?: boolean }>;
    phase: string;
    liveInterim: string;
    onBack: () => void;
  } = $props();

  let conversationEl = $state<HTMLDivElement | null>(null);
  let userScrolledUp = $state(false);

  function handleScroll() {
    if (!conversationEl) return;
    const atBottom =
      conversationEl.scrollHeight - conversationEl.scrollTop - conversationEl.clientHeight < 40;
    userScrolledUp = !atBottom;
  }

  function handleWheel(event: WheelEvent) {
    if (!conversationEl) return;
    event.stopPropagation();
    const delta =
      event.deltaMode === 1
        ? event.deltaY * 20
        : event.deltaMode === 2
          ? event.deltaY * conversationEl.clientHeight
          : event.deltaY;
    conversationEl.scrollTop += delta;
    handleScroll();
  }

  $effect(() => {
    void messages;
    if (conversationEl && !userScrolledUp) {
      requestAnimationFrame(() => {
        if (conversationEl && !userScrolledUp)
          conversationEl.scrollTop = conversationEl.scrollHeight;
      });
    }
  });
</script>

<div class="transcript-view">
  <div
    class="conversation"
    bind:this={conversationEl}
    onscroll={handleScroll}
    onwheel={handleWheel}
    aria-live="polite"
    aria-label="စကားပြောမှတ်တမ်း"
  >
    {#if messages.length === 0}
      <p class="empty-hint">မှတ်တမ်းမရှိသေးပါ။</p>
    {/if}
    {#each messages as message, index (`${index}-${message.role}`)}
      <article class="message" class:user={message.role === 'user'}>
        <span class="message-role">{message.role === 'user' ? 'သင်' : 'NOVA'}</span>
        <p>{message.text || (phase === 'thinking' || phase === 'speaking' ? '…' : '')}</p>
        {#if message.interrupted}
          <small class="interrupted-note">အဖြေကို စကားပြောခြင်းဖြင့် ရပ်ထားသည်</small>
        {/if}
      </article>
    {/each}
    {#if liveInterim.trim() && phase === 'listening'}
      <article class="message user interim">
        <span class="message-role">သင်</span>
        <p>{liveInterim}</p>
      </article>
    {/if}
  </div>
  <button class="back-button gesture-hoverable" type="button" onclick={onBack}>
    call သို့ ပြန်
  </button>
</div>

<style>
  .transcript-view {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
    gap: 8px;
  }
  .conversation {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 4px 2px;
    overflow-y: auto;
    overflow-x: hidden;
    user-select: text;
    -webkit-user-select: text;
    touch-action: pan-y;
    overscroll-behavior-y: contain;
  }
  .message {
    align-self: flex-start;
    max-width: 90%;
    padding: 9px 12px;
    background: rgba(0, 243, 255, 0.07);
    border-inline-start: 2px solid rgba(0, 243, 255, 0.6);
    overflow-wrap: anywhere;
  }
  .message.user {
    align-self: flex-end;
    background: rgba(164, 255, 207, 0.07);
    border-inline-start: 0;
    border-inline-end: 2px solid rgba(164, 255, 207, 0.7);
  }
  .message.interim {
    opacity: 0.72;
    border-inline-end-style: dashed;
  }
  .message-role {
    color: rgba(0, 243, 255, 0.7);
    font-size: 0.65rem;
    letter-spacing: 0.1em;
  }
  .message p,
  .empty-hint {
    margin: 4px 0 0;
    white-space: pre-wrap;
    line-height: 1.55;
    font-size: 0.84rem;
  }
  .empty-hint {
    color: rgba(215, 251, 255, 0.6);
    text-align: center;
  }
  .interrupted-note {
    display: block;
    color: rgba(215, 251, 255, 0.55);
    font-size: 0.68rem;
  }
  .back-button {
    align-self: center;
    padding: 7px 13px;
    border: 1px solid rgba(0, 243, 255, 0.45);
    border-radius: 6px;
    background: rgba(0, 243, 255, 0.07);
    color: #00f3ff;
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
  }
</style>
