import { describe, it, expect } from 'vitest';
import { classifyGeminiError as c } from '../geminiError';

const api = (status: number, message: string) => Object.assign(new Error(message), { status });

describe('classifyGeminiError', () => {
  it('separates location 400 from other 400s', () => {
    expect(c(api(400, 'User location is not supported for the API use.')))
      .toMatchObject({ kind: 'unsupported_location', disableForSession: true, tryNextModel: false });
    expect(c(api(400, 'INVALID_ARGUMENT')).kind).toBe('bad_request');
    expect(c(api(400, 'API key not valid')).kind).toBe('auth');
  });
  it.each([[401, 'auth'], [403, 'auth'], [404, 'model_missing'], [429, 'quota'], [503, 'server']])
    ('%i -> %s', (s, k) => expect(c(api(s as number, 'x')).kind).toBe(k));
  it('reads string errors and network failures', () => {
    expect(c('HTTP 429: quota').kind).toBe('quota');
    expect(c(new TypeError('Failed to fetch')).kind).toBe('network');
    expect(c('something odd').kind).toBe('unknown');
  });
});
