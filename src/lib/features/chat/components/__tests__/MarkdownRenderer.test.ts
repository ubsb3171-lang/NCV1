import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as renderComponent, waitFor } from '@testing-library/svelte';
import { isTauri } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { getAllowedExternalUrl, renderMarkdown } from '../markdown';
import MarkdownRenderer from '../MarkdownRenderer.svelte';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn() }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }));

function render(content: string): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = renderMarkdown(content);
  return container;
}

describe('MarkdownRenderer', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.mocked(isTauri).mockReturnValue(false);
  });

  it('removes script elements', () => {
    const container = render('<script>alert(1)</script>');

    expect(container.querySelector('script')).toBeNull();
  });

  it('strips inline event handlers from images', () => {
    const container = render('<img src=x onerror=alert(1)>');

    expect(container.querySelector('img')?.hasAttribute('onerror')).toBe(false);
  });

  it('blocks javascript links', () => {
    const container = render('[unsafe](javascript:alert(1))');
    const link = container.querySelector('a');

    expect(link?.hasAttribute('href')).toBe(false);
  });

  it('replaces remote images with alt text and a safe link', () => {
    const container = render('![Diagram](https://example.com/diagram.svg)');
    const link = container.querySelector('a');

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.remote-image-alt')?.textContent).toBe('Diagram');
    expect(link?.textContent).toBe('Open image');
    expect(link?.getAttribute('href')).toBe('https://example.com/diagram.svg');
    expect(link?.getAttribute('target')).toBe('_blank');
  });

  it('allows only HTTP, HTTPS, and mailto URLs for the Tauri opener', () => {
    expect(getAllowedExternalUrl('https://example.com/path')).toBe('https://example.com/path');
    expect(getAllowedExternalUrl('http://example.com')).toBe('http://example.com/');
    expect(getAllowedExternalUrl('mailto:hello@example.com')).toBe('mailto:hello@example.com');
    expect(getAllowedExternalUrl('tel:+15551234567')).toBeNull();
    expect(getAllowedExternalUrl('javascript:alert(1)')).toBeNull();
    expect(getAllowedExternalUrl('not a URL')).toBeNull();
  });

  it('preserves normal markdown and secures links', () => {
    const container = render(
      [
        '# Heading',
        '',
        '- item',
        '',
        '```ts',
        'const value = 1;',
        '```',
        '',
        '**bold**',
        '',
        '[link](https://example.com)',
      ].join('\n'),
    );
    const link = container.querySelector('a');

    expect(container.querySelector('h1')?.textContent).toContain('Heading');
    expect(container.querySelector('ul li')?.textContent).toContain('item');
    expect(container.querySelector('pre code')?.textContent).toContain('const value = 1;');
    expect(container.querySelector('strong')?.textContent).toContain('bold');
    expect(link?.getAttribute('href')).toBe('https://example.com');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.getAttribute('target')).toBe('_blank');
  });

  it.each([
    ['Myanmar', '**bold**မြန်မာ'],
    ['Thai', '**bold**ไทย'],
    ['Devanagari', '**bold**हिन्दी'],
  ])('keeps strong markers literal before %s text', (_script, markdown) => {
    const container = render(markdown);

    expect(container.querySelector('strong')).toBeNull();
    expect(container.textContent?.trimEnd()).toBe(markdown);
  });

  it('uses CJK-friendly emphasis without changing code spans or blocks', () => {
    const container = render(
      ['**太字**です', '`**literal**日本語`', '', '```md', '**literal**日本語', '```'].join('\n'),
    );

    expect(container.querySelector('strong')?.textContent).toBe('太字');
    expect(container.querySelector('code')?.textContent).toBe('**literal**日本語');
    expect(container.querySelector('pre code')?.textContent?.trimEnd()).toBe('**literal**日本語');
  });

  it('renders highlighted code with an accessible copy control', () => {
    const container = render(['```ts', 'const answer: number = 42;', '```'].join('\n'));

    expect(container.querySelector('.code-language')?.textContent).toBe('ts');
    expect(container.querySelector('.code-copy-button')?.getAttribute('aria-label')).toBe(
      'Copy code',
    );
    expect(container.querySelector('pre')?.getAttribute('dir')).toBe('ltr');
    expect(container.querySelector('.hljs-keyword')?.textContent).toBe('const');
  });

  it('renders all heading levels, strikethrough, task lists, and bordered tables', () => {
    const container = render(
      [
        '#### Heading 4',
        '##### Heading 5',
        '###### Heading 6',
        '',
        '~~removed~~',
        '',
        '- [x] completed',
        '- [ ] pending',
        '',
        '| Name | Value |',
        '| --- | --- |',
        '| answer | 42 |',
      ].join('\n'),
    );

    expect(container.querySelector('h4')?.textContent).toBe('Heading 4');
    expect(container.querySelector('h5')?.textContent).toBe('Heading 5');
    expect(container.querySelector('h6')?.textContent).toBe('Heading 6');
    expect(container.querySelector('del')?.textContent).toBe('removed');
    expect(container.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    expect(container.querySelector('.table-scroll table')?.textContent).toContain('42');
    expect(container.querySelector('.table-copy-button')?.getAttribute('aria-label')).toBe(
      'Copy table',
    );
  });

  it('renders Myanmar table cells as a bordered Markdown table', () => {
    const container = render(
      ['| အမည် | အသက် | နေရပ် |', '| --- | ---: | --- |', '| မောင်မောင် | ၁၃ | ရန်ကုန် |'].join(
        '\n',
      ),
    );

    expect(container.querySelectorAll('.table-scroll th')).toHaveLength(3);
    expect(container.querySelector('.table-scroll td')?.textContent).toBe('မောင်မောင်');
    expect(container.querySelector('.table-wrap')).not.toBeNull();
  });

  it('normalizes aligned plain-text rows into a table without converting code blocks', () => {
    const container = render(
      [
        'အမည်    အသက်    နေရပ်',
        'မောင်မောင်    ၁၃    ရန်ကုန်မြို့',
        'မခင်        ၁၂    မန္တလေးမြို့',
      ].join('\n'),
    );
    const code = render(['```text', 'Name  Age', 'Alice  10', 'Bob  12', '```'].join('\n'));

    expect(container.querySelectorAll('.table-scroll th')).toHaveLength(3);
    expect(container.querySelectorAll('.table-scroll tbody tr')).toHaveLength(2);
    expect(code.querySelector('.table-wrap')).toBeNull();
    expect(code.querySelector('pre code')?.textContent).toContain('Name  Age');
  });

  it('renders a heading and numbered Burmese rows as a lined three-column table', () => {
    const container = render(
      ['စဉ် အမည် နေရပ်', '၁ မောင်မောင် ရန်ကုန်', '၂ မခင် မန္တလေး'].join('\n'),
    );
    const table = container.querySelector('.table-scroll table');

    expect(table?.querySelectorAll('thead th')).toHaveLength(3);
    expect(table?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(table?.querySelector('tbody tr:first-child td:nth-child(2)')?.textContent).toBe(
      'မောင်မောင်',
    );
    expect(table?.querySelector('tbody tr:first-child td:nth-child(3)')?.textContent).toBe(
      'ရန်ကုန်',
    );
  });

  it('copies code block content from its rendered control', async () => {
    const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      const { container } = renderComponent(MarkdownRenderer, {
        content: ['```js', 'const answer = 42;', '```'].join('\n'),
      });
      const button = container.querySelector<HTMLButtonElement>('.code-copy-button');

      await fireEvent.click(button!);
      await waitFor(() => expect(button?.textContent).toBe('Copied'));

      expect(writeText).toHaveBeenCalledWith('const answer = 42;');
      await fireEvent.keyDown(button!, { key: 'Enter' });
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    } finally {
      if (previousClipboard) {
        Object.defineProperty(navigator, 'clipboard', previousClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });

  it('copies table rows as tab-separated text', async () => {
    const previousClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockResolvedValue(undefined);
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      });
      const { container } = renderComponent(MarkdownRenderer, {
        content: ['| Name | Qty |', '| --- | --- |', '| Tea | 2 |'].join('\n'),
      });
      const button = container.querySelector<HTMLButtonElement>('.table-copy-button');

      await fireEvent.click(button!);
      await waitFor(() => expect(button?.textContent).toBe('Copied'));

      expect(writeText).toHaveBeenCalledWith('Name\tQty\nTea\t2');
    } finally {
      if (previousClipboard) {
        Object.defineProperty(navigator, 'clipboard', previousClipboard);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });

  it('opens safe Markdown links through the Tauri system opener', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(openUrl).mockResolvedValue(undefined);
    const { container } = renderComponent(MarkdownRenderer, {
      content: '[external](https://example.com/path)',
    });
    const link = container.querySelector<HTMLAnchorElement>('a');

    await fireEvent.click(link!);
    await waitFor(() => {
      expect(openUrl).toHaveBeenCalledWith('https://example.com/path');
    });
  });

  it('renders inline and display math after stripping model-provided styles', () => {
    const container = render(
      [
        '<span style="color: red">unsafe style</span>',
        '',
        'before $x^2$ after',
        '',
        '$$',
        'x + 1',
        '$$',
      ].join('\n'),
    );
    expect(container.querySelector('.math-placeholder')).toBeNull();
    expect(container.querySelectorAll('.katex')).toHaveLength(2);
    expect(container.querySelector('.katex-html [style]')).not.toBeNull();
    expect(container.querySelector('[style="color: red"]')).toBeNull();
    expect(container.querySelector('.katex-mathml annotation')?.textContent).toBe('x^2');
    const paragraph = Array.from(container.querySelectorAll('p')).find((item) =>
      item.querySelector('.math-inline'),
    );
    const outsideMathText = Array.from(paragraph?.childNodes ?? [])
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join('');
    expect(outsideMathText).not.toContain('x^2');
  });

  it('does not interpret currency-like values or code as math', () => {
    const container = render(
      ['Costs $5 and $5.00', '', '`$x^2$`', '', '```md', '$x^2$', '```'].join('\n'),
    );

    expect(container.querySelector('.katex')).toBeNull();
    expect(container.querySelector('code')?.textContent).toBe('$x^2$');
    expect(container.querySelector('pre code')?.textContent?.trimEnd()).toBe('$x^2$');
  });

  it('does not enable trusted HTML links inside math', () => {
    const container = render('$\\href{javascript:alert(1)}{unsafe}$');

    expect(container.querySelector('.katex')).not.toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it('keeps the streaming cursor inline and hides unfinished Markdown syntax', () => {
    const inline = document.createElement('div');
    inline.innerHTML = renderMarkdown('Answer **unfinished', true);
    const cursor = inline.querySelector('.cursor-blink');

    expect(inline.querySelector('strong')).toBeNull();
    expect(inline.textContent?.trimEnd()).toBe('Answer ▋');
    expect(cursor?.parentElement?.tagName).toBe('P');

    const fenced = document.createElement('div');
    fenced.innerHTML = renderMarkdown('Before\n```ts\nconst hidden = true', true);
    expect(fenced.querySelector('pre')).toBeNull();
    expect(fenced.querySelector('.cursor-blink')?.parentElement?.tagName).toBe('P');
  });

  it('preserves prices and completed formatting while streaming', () => {
    const container = document.createElement('div');
    container.innerHTML = renderMarkdown('Cost $5; **ready**', true);

    expect(container.textContent?.trimEnd()).toBe('Cost $5; ready▋');
    expect(container.querySelector('strong')?.textContent).toBe('ready');
    expect(container.querySelector('p .cursor-blink')).not.toBeNull();
  });
});
