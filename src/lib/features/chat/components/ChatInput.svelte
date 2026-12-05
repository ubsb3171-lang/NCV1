<!-- src/lib/components/chat/ChatInput.svelte -->
<script lang="ts">
  let { inputValue, isLoading, onSend, onInputChange } = $props<{
    inputValue: string;
    isLoading: boolean;
    onSend: () => void;
    onInputChange: (value: string) => void;
  }>();

  let textarea = $state<HTMLTextAreaElement | null>(null);

  // 3 visible lines: (font-size 0.82rem ≈ 13.1px) × line-height 1.55 × 3 + top/bottom padding 17px ≈ 78px
  const MAX_H = 78;

  function resize() {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, MAX_H) + 'px';
  }

  $effect(() => {
    if (inputValue === '' && textarea) {
      textarea.style.height = 'auto';
    }
  });

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
    // Shift+Enter → native textarea newline (no intercept needed)
  }

  // Rough character count for the counter badge
  let charCount = $derived(inputValue.length);
</script>

<div class="composer" class:active={!isLoading}>
  <div class="corner-tl" aria-hidden="true"></div>
  <div class="corner-br" aria-hidden="true"></div>

  <textarea
    bind:this={textarea}
    rows="1"
    placeholder={isLoading ? 'Processing…' : 'Message NOVA…'}
    value={inputValue}
    oninput={(e) => {
      onInputChange(e.currentTarget.value);
      resize();
    }}
    onkeydown={handleKeydown}
    disabled={isLoading}
    spellcheck="false"
    autocomplete="off"></textarea>

  <div class="composer-footer">
    <!-- Left: attach button (future) -->
    <div class="footer-left">
      <button
        class="icon-btn gesture-hoverable"
        title="Attach file (coming soon)"
        aria-label="Attach file"
        disabled
        type="button"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      </button>
    </div>

    <!-- Right: char counter + send -->
    <div class="footer-right">
      {#if charCount > 80}
        <span class="char-count" class:warn={charCount > 900} aria-live="polite">
          {charCount}
        </span>
      {/if}

      {#if isLoading}
        <button
          class="stop-btn gesture-hoverable"
          title="Stop generation"
          aria-label="Stop generation"
          type="button"
          onclick={() => {
            /* future: stop stream */
          }}
        >
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6" y="6" width="12" height="12" rx="1" />
          </svg>
          Stop
        </button>
      {:else}
        <button
          class="send-btn gesture-hoverable"
          onclick={onSend}
          disabled={!inputValue.trim()}
          aria-label="Send message (Enter)"
          title="Send  Enter"
          type="button"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <line x1="22" y1="2" x2="11" y2="13" />
            <polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
          Send
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  /* ── Shell ───────────────────────────────────────────────── */
  .composer {
    position: relative;
    display: flex;
    flex-direction: column;
    background: rgba(1, 8, 16, 0.75);
    border: 1px solid rgba(0, 243, 255, 0.2);
    border-radius: 6px;
    transition:
      border-color 0.2s,
      box-shadow 0.2s;
    /* allow inner scroll, but don't clip textarea */
    overflow: visible;
  }
  .composer:focus-within {
    border-color: rgba(0, 243, 255, 0.6);
    box-shadow:
      0 0 0 1px rgba(0, 243, 255, 0.08),
      0 0 20px rgba(0, 243, 255, 0.1) inset;
  }
  /* scan-line gradient overlay */
  .composer::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: linear-gradient(180deg, rgba(0, 243, 255, 0.025) 0%, transparent 55%);
    pointer-events: none;
    z-index: 0;
  }

  /* corner notch accents */
  .corner-tl,
  .corner-br {
    position: absolute;
    width: 14px;
    height: 14px;
    pointer-events: none;
    z-index: 1;
  }
  .corner-tl {
    top: -1px;
    left: -1px;
    border-top: 1.5px solid rgba(0, 243, 255, 0.55);
    border-left: 1.5px solid rgba(0, 243, 255, 0.55);
    border-radius: 4px 0 0 0;
  }
  .corner-br {
    bottom: -1px;
    right: -1px;
    border-bottom: 1.5px solid rgba(0, 243, 255, 0.55);
    border-right: 1.5px solid rgba(0, 243, 255, 0.55);
    border-radius: 0 0 4px 0;
  }

  /* ── Textarea ─────────────────────────────────────────────── */
  textarea {
    position: relative;
    z-index: 1;
    background: transparent;
    border: none;
    outline: none;
    resize: none;
    color: #c8eeff;
    caret-color: #00f3ff;
    font-family: inherit;
    font-size: 0.82rem;
    line-height: 1.55;
    letter-spacing: 0.4px;
    padding: 11px 14px 6px 14px;
    min-height: 40px;
    max-height: 78px; /* ≈ 3 lines */
    overflow-y: auto;
    /* allow OS scroll & text selection */
    user-select: text;
    -webkit-user-select: text;
    touch-action: pan-y;
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 243, 255, 0.2) transparent;
  }
  textarea::placeholder {
    color: rgba(0, 243, 255, 0.28);
    letter-spacing: 0.5px;
  }
  textarea:disabled {
    color: rgba(0, 243, 255, 0.3);
    cursor: default;
  }
  textarea::-webkit-scrollbar {
    width: 3px;
  }
  textarea::-webkit-scrollbar-thumb {
    background: rgba(0, 243, 255, 0.2);
    border-radius: 2px;
  }

  /* ── Footer ───────────────────────────────────────────────── */
  .composer-footer {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 3px 6px 5px 8px;
    gap: 6px;
  }

  .footer-left,
  .footer-right {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  /* ── Attach / icon button ─────────────────────────────────── */
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    background: transparent;
    border: 1px solid rgba(0, 243, 255, 0.15);
    border-radius: 4px;
    color: rgba(0, 243, 255, 0.35);
    cursor: pointer;
    transition:
      color 0.15s,
      border-color 0.15s,
      background 0.15s;
    user-select: none;
    -webkit-user-select: none;
  }
  .icon-btn svg {
    width: 14px;
    height: 14px;
  }
  :global(html:not([data-pointer-source='gesture'])) .icon-btn:hover:not(:disabled),
  .icon-btn:global([data-gesture-hover]):not(:disabled) {
    color: #00f3ff;
    border-color: rgba(0, 243, 255, 0.4);
    background: rgba(0, 243, 255, 0.07);
  }
  .icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }

  /* ── Char counter ─────────────────────────────────────────── */
  .char-count {
    font-size: 0.6rem;
    color: rgba(0, 243, 255, 0.35);
    font-variant-numeric: tabular-nums;
    min-width: 24px;
    text-align: right;
    user-select: none;
    -webkit-user-select: none;
  }
  .char-count.warn {
    color: rgba(255, 170, 0, 0.7);
  }

  /* ── Send button ──────────────────────────────────────────── */
  .send-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: rgba(0, 243, 255, 0.07);
    border: 1px solid rgba(0, 243, 255, 0.28);
    border-radius: 4px;
    color: #00f3ff;
    font-family: inherit;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 1.4px;
    text-transform: uppercase;
    padding: 4px 12px 4px 9px;
    cursor: pointer;
    transition:
      background 0.15s,
      box-shadow 0.15s,
      border-color 0.15s;
    white-space: nowrap;
    user-select: none;
    -webkit-user-select: none;
  }
  .send-btn svg {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
    transform: translateX(1px);
  }
  :global(html:not([data-pointer-source='gesture'])) .send-btn:hover:not(:disabled),
  .send-btn:global([data-gesture-hover]):not(:disabled) {
    background: rgba(0, 243, 255, 0.14);
    border-color: #00f3ff;
    box-shadow: 0 0 10px rgba(0, 243, 255, 0.3);
  }
  .send-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }

  /* ── Stop button (while streaming) ───────────────────────── */
  .stop-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    background: rgba(255, 60, 60, 0.08);
    border: 1px solid rgba(255, 80, 80, 0.3);
    border-radius: 4px;
    color: rgba(255, 120, 120, 0.9);
    font-family: inherit;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 1px;
    text-transform: uppercase;
    padding: 4px 12px 4px 9px;
    cursor: pointer;
    transition:
      background 0.15s,
      box-shadow 0.15s;
    user-select: none;
    -webkit-user-select: none;
  }
  .stop-btn svg {
    width: 10px;
    height: 10px;
    flex-shrink: 0;
  }
  :global(html:not([data-pointer-source='gesture'])) .stop-btn:hover,
  .stop-btn:global([data-gesture-hover]) {
    background: rgba(255, 60, 60, 0.18);
    box-shadow: 0 0 8px rgba(255, 60, 60, 0.25);
  }
</style>
