import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as renderComponent, waitFor } from '@testing-library/svelte';
import { renderMarkdown } from '../markdown';
import MarkdownRenderer from '../MarkdownRenderer.svelte';

function render(content: string): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = renderMarkdown(content);
  return container;
}

describe('MarkdownRenderer', () => {
  afterEach(() => cleanup());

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
});
