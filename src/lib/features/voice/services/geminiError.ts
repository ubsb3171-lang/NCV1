export type GeminiErrorClass =
  | 'unsupported_location' | 'bad_request' | 'auth' | 'model_missing'
  | 'quota' | 'server' | 'network' | 'unknown';

export interface ClassifiedError {
  kind: GeminiErrorClass;
  status?: number;
  raw: string;                // UI "အသေးစိတ်" အတွက် မူရင်းစာသား
  tryNextModel: boolean;
  disableForSession: boolean;
}

function rawText(error: unknown): string {
  if (typeof error === 'string') return error;      // Tauri invoke error
  if (error instanceof Error) return error.message; // SDK ApiError
  try { return JSON.stringify(error) ?? String(error); } catch { return String(error); }
}

function httpStatus(error: unknown, raw: string): number | undefined {
  const s = (error as { status?: unknown } | null)?.status;
  if (typeof s === 'number') return s;
  const m = raw.match(/(?:"code"\s*:\s*|\bHTTP\s+|\bstatus(?:\s+code)?[:\s]+)([45]\d\d)\b/i);
  return m ? Number(m[1]) : undefined;
}

function kindOf(status: number | undefined, raw: string): GeminiErrorClass {
  if (/user location is not supported/i.test(raw)) return 'unsupported_location';
  if (status === 400) return /API_KEY_INVALID|API key not valid/i.test(raw) ? 'auth' : 'bad_request';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'model_missing';
  if (status === 429) return 'quota';
  if (status !== undefined && status >= 500) return 'server';
  if (status === undefined && /failed to fetch|network|timed?\s?out|abort|dns|connect/i.test(raw)) return 'network';
  return 'unknown';
}

export function classifyGeminiError(error: unknown): ClassifiedError {
  const raw = rawText(error);
  const status = httpStatus(error, raw);
  const kind = kindOf(status, raw);
  return {
    kind, status, raw,
    tryNextModel: kind === 'model_missing' || kind === 'quota' || kind === 'server',
    disableForSession: kind === 'unsupported_location' || kind === 'auth',
  };
}
