import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  writeTauriError: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/plugin-log', () => ({ error: mocks.writeTauriError }));
vi.mock('$lib/config/config', () => ({
  APP_CONFIG: { logLevel: 'info', apiBaseUrl: '', mockMode: false, timeoutMs: 15000 },
}));

import { initGlobalErrorHandler } from '../errorHandler';
import { logger } from '$lib/utils/logger';

function makeRejectionEvent(reason: unknown): PromiseRejectionEvent {
  const event = new Event('unhandledrejection') as PromiseRejectionEvent;
  Object.defineProperty(event, 'reason', { value: reason });
  return event;
}

function capturedOutput(): string {
  const diagnostics = vi
    .mocked(console.debug)
    .mock.calls.flatMap(([label, fields]) => [
      String(label),
      ...(fields && typeof fields === 'object' ? Object.values(fields).map(String) : []),
    ]);
  return [
    ...vi.mocked(console.error).mock.calls.flat().map(String),
    ...diagnostics,
    ...mocks.writeTauriError.mock.calls.flat().map(String),
  ].join('\n');
}

describe('global error handler', () => {
  beforeEach(() => {
    vi.stubEnv('DEV', true);
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    mocks.writeTauriError.mockClear();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    window.onerror = null;
    window.onunhandledrejection = null;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reports an uncaught error with safe DEV diagnostics and a generic notice', () => {
    const notice = vi.fn();
    window.addEventListener('nova-global-error', notice);
    initGlobalErrorHandler();
    const secret =
      'Bearer fake-bearer Authorization: Bearer fake-auth password=fake-password Cookie: fake-cookie https://example.invalid/?api_key=query-secret';
    const error = new TypeError(secret);
    Object.defineProperty(error, 'cause', { value: new Error('nested-cause-secret') });

    const handled = window.onerror?.(
      secret,
      'https://example.invalid/?token=source-secret',
      1,
      2,
      error,
    );

    expect(handled).toBe(true);
    expect(mocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_UNCAUGHT_EXCEPTION|window');
    expect(console.debug).toHaveBeenCalledWith('[DEV] Application error', {
      code: 'E_UNCAUGHT_EXCEPTION',
      source: 'window',
      type: 'TypeError',
    });
    expect(notice).toHaveBeenCalledTimes(1);
    expect(capturedOutput()).not.toMatch(
      /fake-bearer|fake-auth|fake-password|fake-cookie|query-secret|source-secret|nested-cause-secret/,
    );
    window.removeEventListener('nova-global-error', notice);
  });

  it('reports production window errors without diagnostic details', () => {
    vi.stubEnv('DEV', false);
    initGlobalErrorHandler();
    const secret = 'Bearer fake-token Authorization: Bearer fake-auth';

    window.onerror?.(
      secret,
      'https://example.invalid/?api_key=query-secret',
      1,
      2,
      new Error(secret),
    );

    expect(mocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_UNCAUGHT_EXCEPTION|window');
    expect(console.debug).not.toHaveBeenCalled();
    expect(capturedOutput()).not.toMatch(/fake-token|fake-auth|query-secret/);
  });

  it('reports an unhandled rejection with safe DEV diagnostics', () => {
    initGlobalErrorHandler();
    const secret = 'password=fake-password Cookie: fake-cookie nested-cause-secret';
    const reason = new Error(secret);
    Object.defineProperty(reason, 'cause', { value: new Error('nested-cause-secret') });
    const event = makeRejectionEvent(reason);
    const preventDefault = vi.spyOn(event, 'preventDefault');

    window.onunhandledrejection?.(event);

    expect(mocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_UNHANDLED_REJECTION|window');
    expect(console.debug).toHaveBeenCalledWith('[DEV] Application error', {
      code: 'E_UNHANDLED_REJECTION',
      source: 'window',
      type: 'Error',
    });
    expect(preventDefault).toHaveBeenCalled();
    expect(capturedOutput()).not.toMatch(/fake-password|fake-cookie|nested-cause-secret/);
  });

  it('reports production rejection payloads without exposing their contents', () => {
    vi.stubEnv('DEV', false);
    initGlobalErrorHandler();
    const event = makeRejectionEvent({
      token: 'Bearer fake-token',
      authorization: 'Authorization: fake-auth',
      cookie: 'fake-cookie',
      cause: { password: 'fake-password', url: 'https://example.invalid/?key=query-secret' },
    });

    window.onunhandledrejection?.(event);

    expect(mocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_UNHANDLED_REJECTION|window');
    expect(console.debug).not.toHaveBeenCalled();
    expect(capturedOutput()).not.toMatch(
      /fake-token|fake-auth|fake-cookie|fake-password|query-secret/,
    );
  });

  it('deduplicates the same Error observed by logger and a global handler', () => {
    initGlobalErrorHandler();
    const error = new Error('private error details');

    logger.error('private callsite message', error);
    window.onerror?.('private error details', 'private-source', 1, 1, error);

    expect(mocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_FRONTEND_ERROR|app');
    expect(console.debug).toHaveBeenCalledTimes(1);
    expect(capturedOutput()).not.toContain('private error details');
    expect(capturedOutput()).not.toContain('private callsite message');
  });

  it('deduplicates the same Error observed by logger and an unhandled rejection', () => {
    initGlobalErrorHandler();
    const error = new Error('private rejection details');
    const event = makeRejectionEvent(error);
    const preventDefault = vi.spyOn(event, 'preventDefault');

    logger.error('private rejection callsite', error);
    window.onunhandledrejection?.(event);

    expect(mocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_FRONTEND_ERROR|app');
    expect(console.debug).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalled();
    expect(capturedOutput()).not.toContain('private rejection details');
    expect(capturedOutput()).not.toContain('private rejection callsite');
  });
});
