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

import { logger } from '$lib/utils/logger';
import { APP_CONFIG } from '$lib/config/config';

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
      logger.error('error msg');
      expect(console.error).toHaveBeenCalledWith('[ERROR] Application error');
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
      (APP_CONFIG as { logLevel: string }).logLevel = 'error';

      logger.debug('nope');
      logger.info('nope');
      logger.warn('nope');
      logger.error('yes');

      expect(console.debug).not.toHaveBeenCalled();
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
