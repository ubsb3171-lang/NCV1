import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../markdown';

function render(content: string): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = renderMarkdown(content);
  return container;
}

describe('MarkdownRenderer', () => {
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
});
