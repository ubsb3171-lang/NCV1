import DOMPurify from 'dompurify';
import katex from 'katex';
import { Marked, type Tokens } from 'marked';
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

type MathPlaceholder = { key: string; tex: string; displayMode: boolean };

function looksLikeMath(tex: string): boolean {
  const expression = tex.replace(/\*\*|__|~~/g, '');
  return /\\[A-Za-z]+|[-+*\/=<>^_{}]|\p{Script=Greek}|^\s*[A-Za-z]\s*$/u.test(expression);
}

function isEscaped(source: string, index: number): boolean {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function maskCode(source: string): { masked: string; unfinishedStart?: number } {
  const characters = source.split('');
  let index = 0;
  while (index < source.length) {
    if (source[index] !== '`' || isEscaped(source, index)) {
      index++;
      continue;
    }

    let runLength = 1;
    while (source[index + runLength] === '`') runLength++;
    let closingIndex = index + runLength;
    let closingRunLength = 0;
    while (closingIndex < source.length) {
      const next = source.indexOf('`', closingIndex);
      if (next < 0 || isEscaped(source, next)) break;
      closingRunLength = 1;
      while (source[next + closingRunLength] === '`') closingRunLength++;
      if (runLength >= 3 ? closingRunLength >= runLength : closingRunLength === runLength) {
        closingIndex = next;
        break;
      }
      closingIndex = next + closingRunLength;
      closingRunLength = 0;
    }

    if (closingRunLength === 0) return { masked: characters.join(''), unfinishedStart: index };
    for (let cursor = index; cursor < closingIndex + closingRunLength; cursor++) {
      characters[cursor] = ' ';
    }
    index = closingIndex + closingRunLength;
  }
  return { masked: characters.join('') };
}

function lastUnmatchedDelimiter(source: string, delimiter: string): number | undefined {
  let count = 0;
  let lastIndex = -1;
  for (
    let index = source.indexOf(delimiter);
    index >= 0;
    index = source.indexOf(delimiter, index + delimiter.length)
  ) {
    if (isEscaped(source, index)) continue;
    count++;
    lastIndex = index;
  }
  return count % 2 === 1 ? lastIndex : undefined;
}

function stripIncompleteStreamingSyntax(source: string): string {
  const { masked, unfinishedStart } = maskCode(source);
  if (unfinishedStart !== undefined) return source.slice(0, unfinishedStart);

  const unfinished: number[] = [];
  for (const delimiter of ['**', '__', '~~']) {
    const index = lastUnmatchedDelimiter(masked, delimiter);
    if (index !== undefined) unfinished.push(index);
  }

  let dollarCount = 0;
  let lastMathStart = -1;
  for (let index = masked.indexOf('$'); index >= 0; index = masked.indexOf('$', index + 1)) {
    if (isEscaped(masked, index) || masked[index - 1] === '$' || masked[index + 1] === '$')
      continue;
    dollarCount++;
    lastMathStart = index;
  }
  if (
    dollarCount % 2 === 1 &&
    lastMathStart >= 0 &&
    looksLikeMath(masked.slice(lastMathStart + 1))
  ) {
    unfinished.push(lastMathStart);
  }

  return unfinished.length ? source.slice(0, Math.min(...unfinished)) : source;
}

function createParser(mathParts: Map<string, MathPlaceholder>): Marked {
  const nonce = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  let nextMathPart = 0;
  const makeMathPlaceholder = (tex: string, displayMode: boolean) => {
    const key = `${nonce}-${nextMathPart++}`;
    mathParts.set(key, { key, tex, displayMode });
    return key;
  };
  const renderMathPlaceholder = (token: Tokens.Generic) => {
    const key = token.key;
    return typeof key === 'string'
      ? `<span class="math-placeholder" data-math-placeholder="${key}"></span>`
      : '';
  };

  const parser = new Marked({ breaks: true, gfm: true });
  parser.use(markedCjkFriendly());
  parser.use({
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
        return `<div class="code-block"><div class="code-toolbar"><span class="code-language">${languageLabel}</span><button class="code-copy-button gesture-hoverable" type="button" aria-label="Copy code">Copy</button></div><pre dir="ltr" tabindex="0" aria-label="Scrollable code block"><code dir="ltr" class="hljs language-${languageClass}">${highlighted}</code></pre></div>`;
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
        return `<div class="table-wrap"><div class="table-toolbar"><button class="table-copy-button gesture-hoverable" type="button" aria-label="Copy table">Copy</button></div><div class="table-scroll" role="region" aria-label="Scrollable table" tabindex="0"><table><thead><tr>${headings}</tr></thead><tbody>${body}</tbody></table></div></div>`;
      },
      image({ href, text }) {
        const alt = escapeHtml(text || 'Image');
        return `<span class="remote-image-fallback"><span class="remote-image-alt">${alt}</span> <a href="${escapeHtml(href)}">Open image</a></span>`;
      },
    },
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
      {
        name: 'displayMath',
        level: 'block',
        tokenizer(source) {
          const match =
            /^\$\$[ \t]*\r?\n([\s\S]+?)\r?\n[ \t]*\$\$(?:[ \t]*(?:\r?\n|$))/.exec(source) ??
            /^\$\$([^\r\n]+?)\$\$(?:[ \t]*(?:\r?\n|$))/.exec(source);
          if (!match) return;
          return {
            type: 'displayMath',
            raw: match[0],
            key: makeMathPlaceholder(match[1].trim(), true),
          };
        },
        renderer: renderMathPlaceholder,
      },
      {
        name: 'inlineMath',
        level: 'inline',
        start(source) {
          let index = source.indexOf('$');
          while (index > 0 && source[index - 1] === '\\') {
            index = source.indexOf('$', index + 1);
          }
          return index < 0 ? undefined : index;
        },
        tokenizer(source) {
          if (!source.startsWith('$') || source.startsWith('$$')) return;
          const match = /^\$(?!\$)([^\r\n]*?\S)\$(?!\$)/.exec(source);
          if (!match || !looksLikeMath(match[1])) return;
          return {
            type: 'inlineMath',
            raw: match[0],
            key: makeMathPlaceholder(match[1], false),
          };
        },
        renderer: renderMathPlaceholder,
      },
    ],
  });
  return parser;
}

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

function parseAlignedTableRow(line: string): string[] | undefined {
  if (line.includes('|') || /^\s*(?:#{1,6}\s|[-*+]\s|\d+\.\s|>|`)/.test(line)) {
    return undefined;
  }

  const cells = line
    .trim()
    .split(/\t+| {2,}/)
    .map((cell) => cell.trim());
  return cells.length > 1 && cells.every(Boolean) ? cells : undefined;
}

function toMarkdownTable(rows: string[][]): string[] {
  const escapeCell = (cell: string) => cell.replace(/\|/g, '\\|');
  const formatRow = (row: string[]) => `| ${row.map(escapeCell).join(' | ')} |`;
  return [formatRow(rows[0]), formatRow(rows[0].map(() => '---')), ...rows.slice(1).map(formatRow)];
}

function parseNumberedTableRow(line: string, columnCount: number): string[] | undefined {
  const match = /^\s*([0-9၀-၉]+)[.)။]?\s+(.+?)\s*$/.exec(line);
  if (!match) return undefined;

  const spacedCells = match[2].split(/\t+| {2,}/).map((cell) => cell.trim());
  if (spacedCells.length === columnCount - 1) {
    return [match[1], ...spacedCells];
  }
  if (columnCount === 2) return [match[1], match[2]];
  if (columnCount === 3) {
    const [firstCell, ...remaining] = match[2].split(/\s+/);
    if (!firstCell || remaining.length === 0) return undefined;
    return [match[1], firstCell, remaining.join(' ')];
  }
  return undefined;
}

function findNumberedTableEnd(lines: string[], headerIndex: number, columnCount: number): number {
  let end = headerIndex + 1;
  while (end < lines.length && parseNumberedTableRow(lines[end], columnCount)) end++;
  return end - headerIndex >= 3 ? end : headerIndex;
}

function normalizeAlignedTables(source: string): string {
  const lines = source.split(/\r?\n/);
  const output: string[] = [];
  let codeFence: { character: string; length: number } | undefined;

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (codeFence) {
      output.push(line);
      if (fence && fence[0] === codeFence.character && fence.length >= codeFence.length) {
        codeFence = undefined;
      }
      index++;
      continue;
    }
    if (fence) {
      codeFence = { character: fence[0], length: fence.length };
      output.push(line);
      index++;
      continue;
    }

    const headerCells = parseAlignedTableRow(line) ?? line.trim().split(/\s+/);
    if (headerCells.length >= 2 && headerCells.length <= 3) {
      const numberedTableEnd = findNumberedTableEnd(lines, index, headerCells.length);
      if (numberedTableEnd > index) {
        const rows = [headerCells];
        for (let rowIndex = index + 1; rowIndex < numberedTableEnd; rowIndex++) {
          const row = parseNumberedTableRow(lines[rowIndex], headerCells.length);
          if (row) rows.push(row);
        }
        if (output.length && output[output.length - 1].trim()) output.push('');
        output.push(...toMarkdownTable(rows));
        if (numberedTableEnd < lines.length && lines[numberedTableEnd].trim()) output.push('');
        index = numberedTableEnd;
        continue;
      }
    }

    const firstRow = parseAlignedTableRow(line);
    if (!firstRow) {
      output.push(line);
      index++;
      continue;
    }

    const rows = [firstRow];
    let end = index + 1;
    while (end < lines.length && lines[end].trim()) {
      const row = parseAlignedTableRow(lines[end]);
      if (!row) break;
      rows.push(row);
      end++;
    }

    if (rows.length >= 3 && rows.every((row) => row.length === firstRow.length)) {
      if (output.length && output[output.length - 1].trim()) output.push('');
      output.push(...toMarkdownTable(rows));
      if (end < lines.length && lines[end].trim()) output.push('');
      index = end;
      continue;
    }

    output.push(line);
    index++;
  }

  return output.join('\n');
}

export function renderMarkdown(content: string, isStreaming = false): string {
  if ((!content && !isStreaming) || !purifier) return '';

  const mathParts = new Map<string, MathPlaceholder>();
  const cursorToken = `\uE000${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}\uE001`;
  const renderableContent = isStreaming
    ? stripIncompleteStreamingSyntax(content)
    : normalizeAlignedTables(content);
  const source = isStreaming ? `${renderableContent}${cursorToken}` : renderableContent;
  const parsed = createParser(mathParts).parse(source) as string;
  const sanitized = purifier.sanitize(parsed, {
    FORBID_TAGS: ['style', 'iframe', 'form', 'object', 'embed'],
    FORBID_ATTR: ['style'],
  });
  if (!mathParts.size) {
    return isStreaming
      ? sanitized.replace(cursorToken, '<span class="cursor-blink" aria-hidden="true">▋</span>')
      : sanitized;
  }

  const template = document.createElement('template');
  template.innerHTML = sanitized;
  for (const placeholder of template.content.querySelectorAll<HTMLElement>(
    '[data-math-placeholder]',
  )) {
    const key = placeholder.getAttribute('data-math-placeholder');
    const math = key ? mathParts.get(key) : undefined;
    if (!math) {
      placeholder.removeAttribute('data-math-placeholder');
      continue;
    }

    const renderedMath = document.createElement('span');
    renderedMath.className = math.displayMode ? 'math-display' : 'math-inline';
    renderedMath.tabIndex = 0;
    renderedMath.setAttribute('aria-label', 'Math expression');
    renderedMath.innerHTML = katex.renderToString(math.tex, {
      displayMode: math.displayMode,
      output: 'htmlAndMathml',
      throwOnError: false,
      trust: false,
    });
    placeholder.replaceWith(renderedMath);
  }
  const rendered = template.innerHTML;
  return isStreaming
    ? rendered.replace(cursorToken, '<span class="cursor-blink" aria-hidden="true">▋</span>')
    : rendered;
}

export function getAllowedExternalUrl(href: string): string | null {
  try {
    const url = new URL(href);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
