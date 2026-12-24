/**
 * Streaming guard for Nova's spoken answers. The model sometimes reads back the
 * "[overheard, not addressed to you]" tag from session memory; that must never reach
 * the transcript or TTS. Only a leading tag is handled, and nothing is held back unless the
 * answer starts with "[" (so normal answers add no latency).
 */
const TAG = '[overheard';
const MAX_TAG_LENGTH = 80;

export interface AnswerGuard {
  push(chunk: string): string;
  /** Call once the stream ends: releases anything still held back. */
  flush(): string;
}

export function createAnswerGuard(): AnswerGuard {
  let pending = '';
  let decided = false;

  function resolve(final: boolean): string {
    const lead = pending.trimStart();
    if (!lead) return final ? ((decided = true), '') : '';
    if (lead[0] !== '[') {
      decided = true;
      const out = pending;
      pending = '';
      return out;
    }
    const lower = lead.toLowerCase();
    if (lower.length < TAG.length && TAG.startsWith(lower)) {
      if (!final) return '';
      decided = true;
      const out = pending;
      pending = '';
      return out;
    }
    if (!lower.startsWith(TAG)) {
      decided = true;
      const out = pending;
      pending = '';
      return out;
    }
    const close = lead.indexOf(']');
    if (close >= 0) {
      decided = true;
      const out = lead.slice(close + 1).trimStart();
      pending = '';
      return out;
    }
    if (final || lead.length > MAX_TAG_LENGTH) {
      decided = true;
      pending = '';
      return '';
    }
    return '';
  }

  return {
    push(chunk: string): string {
      if (decided) return chunk;
      pending += chunk;
      return resolve(false);
    },
    flush(): string {
      if (decided) return '';
      return resolve(true);
    },
  };
}
