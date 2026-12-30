<!-- src/lib/features/chat/components/MarkdownRenderer.svelte -->
<script lang="ts">
  import { renderMarkdown } from './markdown';

  let { content, isStreaming = false } = $props<{
    content: string;
    isStreaming?: boolean;
  }>();

  let rendered = $derived.by(() => {
    return renderMarkdown(content);
  });

  async function copyCode(button: HTMLButtonElement) {
    const code = button.closest('.code-block')?.querySelector('pre code');
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent ?? '');
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Copy failed';
    }
    window.setTimeout(() => {
      if (button.isConnected) button.textContent = 'Copy';
    }, 1200);
  }

  function handleRenderedClick(event: MouseEvent) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>('.code-copy-button');
    if (button) void copyCode(button);
  }

  function handleRenderedKeydown(event: KeyboardEvent) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>('.code-copy-button');
    if (!button || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    void copyCode(button);
  }
</script>

<!-- The handler delegates only to native buttons injected by the Markdown renderer. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="markdown-body {isStreaming ? 'streaming' : ''}"
  dir="auto"
  role="group"
  aria-label="Message content"
  onclick={handleRenderedClick}
  onkeydown={handleRenderedKeydown}
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {@html rendered}
  {#if isStreaming}
    <span class="cursor-blink" aria-hidden="true">▋</span>
  {/if}
</div>

<style>
  .markdown-body {
    font-family: 'Noto Sans Myanmar', 'Segoe UI', sans-serif;
    line-height: 1.7;
    word-break: break-word;
    font-size: 0.9rem;
    letter-spacing: 0;
  }

  /* Paragraphs */
  .markdown-body :global(p) {
    margin: 0 0 8px 0;
  }
  .markdown-body :global(p:last-child) {
    margin-bottom: 0;
  }

  /* Headings */
  .markdown-body :global(h1),
  .markdown-body :global(h2),
  .markdown-body :global(h3),
  .markdown-body :global(h4) {
    color: #ffffff;
    margin: 10px 0 6px 0;
    font-weight: 600;
    text-shadow: 0 0 8px rgba(0, 243, 255, 0.5);
  }
  .markdown-body :global(h1) {
    font-size: 1rem;
  }
  .markdown-body :global(h2) {
    font-size: 0.95rem;
  }
  .markdown-body :global(h3) {
    font-size: 0.9rem;
  }

  /* Inline code */
  .markdown-body :global(code:not(pre code)) {
    background: rgba(0, 243, 255, 0.08);
    border: 1px solid rgba(0, 243, 255, 0.2);
    border-radius: 3px;
    padding: 1px 5px;
    font-family: 'SF Mono', 'Consolas', 'Courier New', monospace;
    font-size: 0.78rem;
    color: #7df9ff;
  }

  /* Code blocks */
  .markdown-body :global(.code-block) {
    margin: 8px 0;
    overflow: hidden;
    background: rgba(0, 0, 0, 0.5);
    border: 1px solid rgba(0, 243, 255, 0.15);
    border-inline-start: 3px solid rgba(0, 243, 255, 0.5);
    border-radius: 4px;
  }
  .markdown-body :global(.code-toolbar) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 4px 10px;
    border-bottom: 1px solid rgba(0, 243, 255, 0.12);
    color: rgba(200, 238, 255, 0.72);
    font:
      0.68rem 'Segoe UI',
      sans-serif;
  }
  .markdown-body :global(.code-language) {
    overflow: hidden;
    text-overflow: ellipsis;
    text-transform: uppercase;
  }
  .markdown-body :global(.code-copy-button) {
    padding: 2px 6px;
    border: 1px solid transparent;
    border-radius: 3px;
    background: transparent;
    color: rgba(200, 238, 255, 0.76);
    font: inherit;
    cursor: pointer;
  }
  .markdown-body :global(.code-copy-button:focus-visible) {
    outline: 1px solid #00f3ff;
    outline-offset: 2px;
  }
  :global(html:not([data-pointer-source='gesture']))
    .markdown-body
    :global(.code-copy-button:hover),
  .markdown-body :global(.code-copy-button[data-gesture-hover]) {
    border-color: rgba(0, 243, 255, 0.35);
    color: #00f3ff;
  }
  .markdown-body :global(pre) {
    max-width: 100%;
    margin: 0;
    padding: 10px 14px;
    overflow-x: auto;
  }
  .markdown-body :global(pre code) {
    background: none;
    border: none;
    padding: 0;
    color: #a8e6cf;
    font-size: 0.76rem;
    line-height: 1.5;
    font-family: 'SF Mono', 'Consolas', 'Courier New', monospace;
  }

  /* Lists */
  .markdown-body :global(ul),
  .markdown-body :global(ol) {
    margin: 6px 0;
    padding-inline-start: 18px;
  }
  .markdown-body :global(li) {
    margin-bottom: 3px;
  }
  .markdown-body :global(ul li::marker) {
    color: rgba(0, 243, 255, 0.6);
  }

  /* Blockquotes */
  .markdown-body :global(blockquote) {
    border-inline-start: 3px solid rgba(0, 243, 255, 0.4);
    margin: 8px 0;
    padding: 4px 12px;
    background: rgba(0, 243, 255, 0.04);
    color: rgba(0, 243, 255, 0.7);
    font-style: italic;
  }

  /* Horizontal rule */
  .markdown-body :global(hr) {
    border: none;
    border-top: 1px solid rgba(0, 243, 255, 0.2);
    margin: 10px 0;
  }

  /* Links */
  .markdown-body :global(a) {
    color: #00f3ff;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  :global(html:not([data-pointer-source='gesture'])) .markdown-body :global(a:hover),
  .markdown-body :global(a[data-gesture-hover]) {
    text-shadow: 0 0 8px rgba(0, 243, 255, 0.6);
  }

  /* Bold / Italic */
  .markdown-body :global(strong) {
    color: #ffffff;
    font-weight: 700;
  }
  .markdown-body :global(em) {
    color: rgba(0, 243, 255, 0.85);
    font-style: normal;
  }

  /* Streaming cursor */
  .cursor-blink {
    display: inline-block;
    color: #00f3ff;
    animation: blink 0.8s step-end infinite;
    margin-inline-start: 1px;
    font-size: 0.9em;
    vertical-align: middle;
  }

  @keyframes blink {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0;
    }
  }
</style>
