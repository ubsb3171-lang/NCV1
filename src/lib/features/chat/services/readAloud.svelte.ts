import { Marked, type Tokens } from 'marked';
import { tts } from '$lib/features/voice/services/ttsService';
import { logger } from '$lib/utils/logger';
import { uiState } from '$lib/stores/uiStore.svelte';

type ReadAloudStatus = 'idle' | 'loading' | 'playing';
type ReadAloudNotice = 'desktop-only' | 'error' | null;

type Playback = {
  generation: number;
  index: number;
  session: number;
  previousOnError: (error: unknown) => void;
};

let nextGeneration = 0;
let playback: Playback | null = null;
let playbackPoll: ReturnType<typeof setInterval> | null = null;
let clickStartedAt = 0;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function clearPlaybackPoll() {
  if (playbackPoll !== null) clearInterval(playbackPoll);
  playbackPoll = null;
}

function maskDisplayMathOutsideCode(markdown: string): string {
  const lines = markdown.split(/(\r?\n)/);
  let fence: { character: string; length: number } | null = null;
  let displayMath = false;
  let output = '';

  for (let index = 0; index < lines.length; index += 2) {
    const line = lines[index] ?? '';
    const newline = lines[index + 1] ?? '';
    const fenceStart = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];

    if (displayMath) {
      output += `${line.replace(/./g, ' ')}${newline}`;
      if (/^\s*\$\$\s*$/.test(line)) displayMath = false;
      continue;
    }
    if (fence) {
      output += `${line}${newline}`;
      if (fenceStart && fenceStart[0] === fence.character && fenceStart.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceStart) {
      output += `${line}${newline}`;
      fence = { character: fenceStart[0], length: fenceStart.length };
      continue;
    }

    let processed = '';
    let cursor = 0;
    let inlineCodeRun = 0;
    while (cursor < line.length) {
      if (inlineCodeRun > 0) {
        const run = line.slice(cursor).match(/^`+/)?.[0]?.length ?? 0;
        if (run >= inlineCodeRun) {
          processed += line.slice(cursor, cursor + run);
          cursor += run;
          inlineCodeRun = 0;
        } else {
          processed += line[cursor++];
        }
        continue;
      }
      const run = line.slice(cursor).match(/^`+/)?.[0]?.length ?? 0;
      if (run > 0) {
        inlineCodeRun = run;
        processed += line.slice(cursor, cursor + run);
        cursor += run;
        continue;
      }
      if (line.startsWith('$$', cursor)) {
        const close = line.indexOf('$$', cursor + 2);
        if (close >= 0) {
          processed += line.slice(cursor, close + 2).replace(/./g, ' ');
          cursor = close + 2;
          continue;
        }
        if (/^\s*\$\$\s*$/.test(line.slice(cursor))) {
          processed += line.slice(cursor).replace(/./g, ' ');
          displayMath = true;
          cursor = line.length;
          continue;
        }
      }
      processed += line[cursor++];
    }
    output += `${processed}${newline}`;
  }
  return output;
}

function inlineText(token: Tokens.Generic): string {
  switch (token.type) {
    case 'code':
    case 'table':
    case 'image':
    case 'html':
    case 'space':
    case 'def':
    case 'hr':
      return '';
    case 'codespan':
    case 'text':
    case 'escape':
      return typeof token.text === 'string' ? token.text : '';
    case 'br':
      return '\n';
    case 'link':
      return Array.isArray(token.tokens)
        ? token.tokens.map((item) => inlineText(item as Tokens.Generic)).join('')
        : typeof token.text === 'string'
          ? token.text
          : '';
    case 'strong':
    case 'em':
    case 'del':
      return Array.isArray(token.tokens)
        ? token.tokens.map((item) => inlineText(item as Tokens.Generic)).join('')
        : '';
    default:
      return Array.isArray(token.tokens)
        ? token.tokens.map((item) => inlineText(item as Tokens.Generic)).join('')
        : typeof token.text === 'string'
          ? token.text
          : '';
  }
}

function blockText(token: Tokens.Generic): string {
  switch (token.type) {
    case 'code':
    case 'table':
    case 'image':
    case 'html':
    case 'def':
      return '';
    case 'space':
      return '';
    case 'hr':
      return '';
    case 'br':
      return '\n';
    case 'list':
      return Array.isArray(token.items)
        ? token.items
            .map((item) => blockText(item as Tokens.Generic))
            .filter(Boolean)
            .join('\n')
        : '';
    case 'list_item':
      return Array.isArray(token.tokens)
        ? token.tokens
            .map((item) => blockText(item as Tokens.Generic))
            .filter(Boolean)
            .join('\n')
        : '';
    case 'blockquote':
    case 'paragraph':
    case 'heading':
    case 'text':
    case 'strong':
    case 'em':
    case 'del':
    case 'link':
      return Array.isArray(token.tokens)
        ? token.tokens.map((item) => inlineText(item as Tokens.Generic)).join('')
        : inlineText(token);
    default:
      return Array.isArray(token.tokens)
        ? token.tokens
            .map((item) => blockText(item as Tokens.Generic))
            .filter(Boolean)
            .join('\n')
        : inlineText(token);
  }
}

export function prepareChatTtsText(markdown: string): string {
  const masked = maskDisplayMathOutsideCode(markdown);
  const tokens = new Marked({ gfm: true }).lexer(masked) as Tokens.Generic[];
  const text = tokens
    .map((token) => blockText(token))
    .filter(Boolean)
    .join('\n')
    .replace(/(?:https?:\/\/|www\.|mailto:)[^\s<>()[\]{}]+/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

class ReadAloudService {
  messageIndex = $state<number | null>(null);
  status = $state<ReadAloudStatus>('idle');
  notice = $state<ReadAloudNotice>(null);

  private active: Playback | null = null;

  private setIdle() {
    clearPlaybackPoll();
    this.active = null;
    playback = null;
    this.status = 'idle';
  }

  private startPlaybackPoll() {
    clearPlaybackPoll();
    playbackPoll = setInterval(() => {
      if (!this.active || playback !== this.active) return;
      if (tts.isSpeaking && this.status === 'loading') {
        this.status = 'playing';
        if (import.meta.env.DEV && clickStartedAt > 0) {
          console.info(
            '[Nova TTS] click-to-first-playback-state',
            Math.round(performance.now() - clickStartedAt),
            'ms',
          );
          clickStartedAt = 0;
        }
      }
    }, 50);
  }

  async play(index: number, markdown: string) {
    this.stop();
    if (uiState.isVoiceCallOpen) return;
    const text = prepareChatTtsText(markdown);
    if (!text) return;
    this.messageIndex = index;
    this.notice = null;
    if (!isTauriRuntime()) {
      this.notice = 'desktop-only';
      return;
    }

    tts.stop();
    const generation = ++nextGeneration;
    const previousOnError = tts.onError;
    const session = tts.sessionId;
    const active: Playback = {
      generation,
      index,
      session,
      previousOnError,
    };
    playback = active;
    this.active = active;
    this.status = 'loading';
    clickStartedAt = performance.now();
    tts.onError = (error) => {
      if (!this.active || playback !== this.active || this.active.generation !== generation) {
        return;
      }
      this.stop();
      this.notice = 'error';
      logger.error('Chat Read aloud failed', error);
    };
    tts.push(text);
    this.startPlaybackPoll();
    await tts.flush();
    if (!this.active || playback !== this.active || this.active.generation !== generation) return;
    this.setIdle();
  }

  stop() {
    const active = this.active;
    if (!active || playback !== active) return;
    clearPlaybackPoll();
    tts.stopSession(active.session);
    tts.onError = active.previousOnError;
    this.setIdle();
    this.notice = null;
  }
}

export const readAloud = new ReadAloudService();
