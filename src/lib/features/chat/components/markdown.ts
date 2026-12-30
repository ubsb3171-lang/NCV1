import DOMPurify from 'dompurify';
import { marked } from 'marked';
import markedCjkFriendly from 'marked-cjk-friendly';

marked.setOptions({
  breaks: true,
  gfm: true,
});
marked.use(markedCjkFriendly());
marked.use({
  extensions: [
    {
      name: 'unicodeAdjacentStrong',
      level: 'inline',
      tokenizer(source) {
        const match =
          /^\*\*[^*\r\n]+\*\*(?=[\p{Script=Myanmar}\p{Script=Thai}\p{Script=Devanagari}])/u.exec(
            source,
          );
        if (!match) return;
        return { type: 'text', raw: match[0], text: match[0] };
      },
    },
  ],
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
