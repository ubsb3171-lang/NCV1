/**
 * Unit tests for logger utility (logger.ts)
 *
 * Verifies:
 * - Each log level calls the correct console method
 * - Log level filtering works (e.g., 'warn' level suppresses 'info')
 * - Error always logs regardless of level
 * - Data parameter is passed through correctly
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const logMocks = vi.hoisted(() => ({
  writeTauriError: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/plugin-log', () => ({ error: logMocks.writeTauriError }));

// We need to mock the APP_CONFIG to control the log level for each test
vi.mock('$lib/config/config', () => ({
  APP_CONFIG: {
    logLevel: 'info', // default for tests, overridden per-test via vi.mocked
    apiBaseUrl: 'https://api.example.com',
    mockMode: false,
    timeoutMs: 15000,
  },
}));

const sensitiveValues = [
  'Bearer fake-bearer-token',
  'AIzaFakeApiKeyValue',
  'password=fake-password',
  'Authorization: Bearer fake-auth-token',
  'Cookie: session=fake-cookie',
  'https://example.invalid/?token=query-secret&api_key=query-key',
  'nested-cause-secret',
];

import { logger } from '$lib/utils/logger';
import { APP_CONFIG } from '$lib/config/config';

function capturedConsoleOutput(): string {
  const diagnostics = vi
    .mocked(console.debug)
    .mock.calls.flatMap(([label, fields]) => [
      String(label),
      ...(fields && typeof fields === 'object' ? Object.values(fields).map(String) : []),
    ]);
  return [
    ...vi.mocked(console.error).mock.calls.flat().map(String),
    ...diagnostics,
    ...logMocks.writeTauriError.mock.calls.flat().map(String),
  ].join('\n');
}

describe('logger', () => {
  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    logMocks.writeTauriError.mockClear();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('at default log level (info)', () => {
    it('should call console.info for info messages', () => {
      logger.info('test message');
      expect(console.info).toHaveBeenCalledWith('[INFO] test message', '');
    });

    it('should call console.warn for warn messages', () => {
      logger.warn('warning msg');
      expect(console.warn).toHaveBeenCalledWith('[WARN] warning msg', '');
    });

    it('should log only a generic safe error marker to the console', () => {
      vi.stubEnv('DEV', false);
      logger.error('error msg');
      expect(console.error).toHaveBeenCalledWith('[ERROR] Application error');
      expect(console.debug).not.toHaveBeenCalled();
    });

    it('should NOT call console.debug when level is info', () => {
      logger.debug('debug msg');
      expect(console.debug).not.toHaveBeenCalled();
    });

    it('should pass data parameter to console methods', () => {
      const data = { userId: 123, action: 'click' };
      logger.info('with data', data);
      expect(console.info).toHaveBeenCalledWith('[INFO] with data', data);
    });

    it('does not forward error details to the local log plugin', () => {
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
      logger.error('Transcript and API key must not be logged', new Error('private data'));
      expect(logMocks.writeTauriError).toHaveBeenCalledWith('E_FRONTEND_ERROR|app');
      expect(logMocks.writeTauriError).not.toHaveBeenCalledWith(
        expect.stringContaining('Transcript'),
      );
    });

    it('emits only allowlisted diagnostics in DEV and omits messages and nested causes', () => {
      vi.stubEnv('DEV', true);
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
      const error = new TypeError(sensitiveValues.join(' '), {
        cause: new Error('nested-cause-secret'),
      });

      logger.error(sensitiveValues.join(' '), error);

      expect(console.error).toHaveBeenCalledWith('[ERROR] Application error');
      expect(console.debug).toHaveBeenCalledWith('[DEV] Application error', {
        code: 'E_FRONTEND_ERROR',
        source: 'app',
        type: 'TypeError',
      });
      expect(logMocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_FRONTEND_ERROR|app');
      const captured = capturedConsoleOutput();
      for (const secret of sensitiveValues) expect(captured).not.toContain(secret);
    });

    it('emits no additional production diagnostics for sensitive error values', () => {
      vi.stubEnv('DEV', false);
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
      const error = new Error(sensitiveValues.join(' '), {
        cause: new Error('nested-cause-secret'),
      });

      logger.error(sensitiveValues.join(' '), error);

      expect(console.error).toHaveBeenCalledExactlyOnceWith('[ERROR] Application error');
      expect(console.debug).not.toHaveBeenCalled();
      expect(logMocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_FRONTEND_ERROR|app');
      const captured = capturedConsoleOutput();
      for (const secret of sensitiveValues) expect(captured).not.toContain(secret);
    });

    it('does not read a custom Error name accessor', () => {
      vi.stubEnv('DEV', true);
      const error = new Error('private');
      Object.defineProperty(error, 'name', {
        get: () => 'Bearer secret-name-value',
      });

      logger.error('private callsite', error);

      expect(console.debug).toHaveBeenCalledWith('[DEV] Application error', {
        code: 'E_FRONTEND_ERROR',
        source: 'app',
        type: 'Error',
      });
      expect(capturedConsoleOutput()).not.toContain('secret-name-value');
    });

    it('reports the same Error object only once', () => {
      vi.stubEnv('DEV', true);
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
      const error = new Error('private');

      logger.error('first observation', error);
      logger.error('second observation', error);

      expect(console.error).toHaveBeenCalledTimes(2);
      expect(logMocks.writeTauriError).toHaveBeenCalledExactlyOnceWith('E_FRONTEND_ERROR|app');
      expect(console.debug).toHaveBeenCalledTimes(1);
    });
  });

  describe('log level filtering', () => {
    it('should suppress info when level is warn', () => {
      // Override the log level for this test
      (APP_CONFIG as { logLevel: string }).logLevel = 'warn';

      logger.info('should be suppressed');
      logger.warn('should appear');

      expect(console.info).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalled();

      // Restore
      (APP_CONFIG as { logLevel: string }).logLevel = 'info';
    });

    it('should show debug when level is debug', () => {
      (APP_CONFIG as { logLevel: string }).logLevel = 'debug';

      logger.debug('debug visible');
      expect(console.debug).toHaveBeenCalledWith('[DEBUG] debug visible', '');

      (APP_CONFIG as { logLevel: string }).logLevel = 'info';
    });

    it('should only show errors when level is error', () => {
      vi.stubEnv('DEV', true);
      (APP_CONFIG as { logLevel: string }).logLevel = 'error';

      logger.debug('nope');
      logger.info('nope');
      logger.warn('nope');
      logger.error('yes');

      expect(console.debug).toHaveBeenCalledWith('[DEV] Application error', {
        code: 'E_FRONTEND_ERROR',
        source: 'app',
      });
      expect(console.info).not.toHaveBeenCalled();
      expect(console.warn).not.toHaveBeenCalled();
      expect(console.error).toHaveBeenCalledTimes(1);

      (APP_CONFIG as { logLevel: string }).logLevel = 'info';
    });
  });

  describe('error method', () => {
    it('should always log errors regardless of configured level', () => {
      // Even at the strictest non-silent level (error), errors should show
      (APP_CONFIG as { logLevel: string }).logLevel = 'error';

      logger.error('critical failure');
      expect(console.error).toHaveBeenCalledWith('[ERROR] Application error');

      (APP_CONFIG as { logLevel: string }).logLevel = 'info';
    });
  });
});
