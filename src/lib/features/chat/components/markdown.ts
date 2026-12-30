import DOMPurify from 'dompurify';
import { marked } from 'marked';
import markedCjkFriendly from 'marked-cjk-friendly';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import typescript from 'highlight.js/lib/languages/typescript';

for (const [name, language] of Object.entries({
  bash,
  javascript,
  json,
  python,
  rust,
  typescript,
})) {
  hljs.registerLanguage(name, language);
}

const languageAliases: Record<string, string> = {
  js: 'javascript',
  py: 'python',
  rs: 'rust',
  sh: 'bash',
  shell: 'bash',
  ts: 'typescript',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

marked.setOptions({
  breaks: true,
  gfm: true,
});
marked.use({
  renderer: {
    code({ text, lang }) {
      const requestedLanguage = lang?.trim().split(/\s+/, 1)[0].toLowerCase() ?? '';
      const language = languageAliases[requestedLanguage] ?? requestedLanguage;
      const supportedLanguage = hljs.getLanguage(language) ? language : '';
      const highlighted = supportedLanguage
        ? hljs.highlight(text, { language: supportedLanguage, ignoreIllegals: true }).value
        : escapeHtml(text);
      const languageClass = supportedLanguage || 'plaintext';
      const languageLabel = escapeHtml(requestedLanguage || 'Code');
      return `<div class="code-block"><div class="code-toolbar"><span class="code-language">${languageLabel}</span><button class="code-copy-button gesture-hoverable" type="button" aria-label="Copy code">Copy</button></div><pre dir="ltr"><code dir="ltr" class="hljs language-${languageClass}">${highlighted}</code></pre></div>`;
    },
    table({ header, rows }) {
      const headings = header
        .map((cell) => `<th scope="col">${this.parser.parseInline(cell.tokens)}</th>`)
        .join('');
      const body = rows
        .map(
          (row) =>
            `<tr>${row.map((cell) => `<td>${this.parser.parseInline(cell.tokens)}</td>`).join('')}</tr>`,
        )
        .join('');
      return `<div class="table-wrap"><div class="table-toolbar"><span>Table</span><button class="table-copy-button gesture-hoverable" type="button" aria-label="Copy table">Copy</button></div><div class="table-scroll"><table><thead><tr>${headings}</tr></thead><tbody>${body}</tbody></table></div></div>`;
    },
  },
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
