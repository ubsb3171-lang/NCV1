const MAX_TAG_LENGTH = 80;
const CLOSERS: Record<string, string> = { '[': ']', '(': ')', '<': '>' };
const LEADING_ARTIFACTS = /^[\s,.;:!?၊။၊!?…]+/u;
const EXACT_MARKERS = new Set([
  'interrupted',
  'interrupted by user',
  'interrupted by the user',
  'cut off',
  'cut_off',
]);
const SHORT_NOISE_WORDS = new Set([
  'noise',
  'music',
  'silence',
  'inaudible',
  'laughs',
  'laugh',
  'laughter',
  'applause',
]);
const SOUND_OF_NOISE = /^sounds?\s+of\s+([a-z]+)$/u;
const OVERHEARD_MARKER = /^overheard(?:\s*[,:\-\u2013\u2014].*)?$/u;
const ROLE_PREFIX_MARKER = /^(?:system|user|assistant|nova)\s*:.+/u;

export interface AnswerGuard {
  push(chunk: string): string;
  flush(): string;
}

export function createAnswerGuard(): AnswerGuard {
  let pending = '';
  let pendingClose = '';
  let discardClose = '';
  let removedSegment = false;
  let lastOutputChar = '';
  let finished = false;

  function normalizeSegment(segment: string): string {
    return segment
      .trim()
      .toLowerCase()
      .replace(/\s+/gu, ' ')
      .replace(/[.!?…]+$/u, '')
      .trim();
  }

  function isDenied(segment: string): boolean {
    const normalized = normalizeSegment(segment);
    if (!normalized) return false;
    if (EXACT_MARKERS.has(normalized) || SHORT_NOISE_WORDS.has(normalized)) {
      return true;
    }
    const soundMatch = SOUND_OF_NOISE.exec(normalized);
    if (soundMatch && SHORT_NOISE_WORDS.has(soundMatch[1])) {
      return true;
    }
    if (OVERHEARD_MARKER.test(normalized)) {
      return true;
    }
    return ROLE_PREFIX_MARKER.test(normalized);
  }

  function emit(text: string, output: string[]): void {
    if (!text) return;
    if (removedSegment) {
      text = text.replace(LEADING_ARTIFACTS, '');
      if (!text) return;
      if (/[\p{L}\p{N}]$/u.test(lastOutputChar) && /^[\p{L}\p{N}]/u.test(text)) {
        text = ` ${text}`;
      }
      removedSegment = false;
    }
    output.push(text);
    lastOutputChar = text.at(-1) ?? lastOutputChar;
  }

  function process(chunk: string): string {
    const output: string[] = [];
    let index = 0;
    while (index < chunk.length) {
      const character = chunk[index];
      if (discardClose) {
        if (character === discardClose) discardClose = '';
        index += 1;
        continue;
      }
      if (pending) {
        pending += character;
        index += 1;
        if (character === pendingClose) {
          if (isDenied(pending.slice(1, -1))) {
            removedSegment = true;
          } else {
            emit(pending, output);
          }
          pending = '';
          pendingClose = '';
        } else if (pending.length > MAX_TAG_LENGTH) {
          if (isDenied(pending.slice(1))) {
            removedSegment = true;
            discardClose = pendingClose;
          } else {
            emit(pending, output);
          }
          pending = '';
          pendingClose = '';
        }
        continue;
      }

      const openingIndex = chunk.slice(index).search(/[\[(<]/u);
      if (openingIndex < 0) {
        emit(chunk.slice(index), output);
        break;
      }
      const start = index + openingIndex;
      emit(chunk.slice(index, start), output);
      pending = chunk[start];
      pendingClose = CLOSERS[pending];
      index = start + 1;
    }
    return output.join('');
  }

  return {
    push(chunk: string): string {
      if (finished) return chunk;
      return process(chunk);
    },
    flush(): string {
      if (finished) return '';
      finished = true;
      if (pending) {
        if (isDenied(pending.slice(1))) {
          removedSegment = true;
        } else {
          const output: string[] = [];
          emit(pending, output);
          pending = '';
          return output.join('');
        }
        pending = '';
      }
      return '';
    },
  };
}
