import DOMPurify from 'dompurify';
import { marked } from 'marked';

marked.setOptions({
  breaks: true,
  gfm: true,
});

const purifier = typeof window === 'undefined' ? null : DOMPurify;

if (purifier) {
  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (!(node instanceof Element) || node.localName !== 'a') return;

    const href = node.getAttribute('href');
    if (!href || !/^(https?:|mailto:)/i.test(href)) {
      node.removeAttribute('href');
    }

    node.setAttribute('rel', 'noopener noreferrer');
    node.setAttribute('target', '_blank');
  });
}

export function renderMarkdown(content: string): string {
  if (!content || !purifier) return '';

  const parsed = marked.parse(content) as string;
  return purifier.sanitize(parsed, {
    FORBID_TAGS: ['style', 'iframe', 'form', 'object', 'embed'],
    FORBID_ATTR: ['style'],
  });
}
