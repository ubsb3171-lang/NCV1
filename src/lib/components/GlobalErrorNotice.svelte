<script lang="ts">
  import { onMount } from 'svelte';
  import { initGlobalErrorHandler } from '$lib/services/errorHandler';

  let visible = $state(false);

  onMount(() => {
    const showNotice = () => {
      visible = true;
    };
    window.addEventListener('nova-global-error', showNotice);
    initGlobalErrorHandler();
    return () => window.removeEventListener('nova-global-error', showNotice);
  });
</script>

{#if visible}
  <aside class="global-error-notice" role="alert">
    <span>အက်ပ်တွင် ပြဿနာတစ်ခု ဖြစ်နေပါသည်။ ပြန်ကြိုးစားပါ။</span>
    <button type="button" aria-label="Dismiss error notice" onclick={() => (visible = false)}
      >×</button
    >
  </aside>
{/if}

<style>
  .global-error-notice {
    position: fixed;
    z-index: 20000;
    inset-block-start: 12px;
    inset-inline-end: 12px;
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: min(440px, calc(100vw - 24px));
    padding: 10px 12px;
    border: 1px solid rgba(255, 100, 80, 0.45);
    border-radius: 6px;
    background: rgba(26, 13, 14, 0.96);
    color: #ffe3dd;
    font-size: 0.8rem;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.35);
  }

  .global-error-notice button {
    flex: none;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 1.1rem;
    cursor: pointer;
  }
</style>
