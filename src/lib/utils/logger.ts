// src/lib/utils/logger.ts
import { error as writeTauriError } from '@tauri-apps/plugin-log';
import { APP_CONFIG } from '$lib/config/config';

type LogData = unknown;
export type AppErrorCode = 'E_FRONTEND_ERROR' | 'E_UNCAUGHT_EXCEPTION' | 'E_UNHANDLED_REJECTION';
export type AppErrorModule = 'app' | 'window';

export function reportAppError(code: AppErrorCode, module: AppErrorModule): void {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  void writeTauriError(`${code}|${module}`).catch(() => {
    console.error('[ERROR] Local error log unavailable');
  });
}

const shouldLog = (level: 'debug' | 'info' | 'warn' | 'error'): boolean => {
  const levels = ['debug', 'info', 'warn', 'error'];
  const currentIndex = levels.indexOf(APP_CONFIG.logLevel);
  const targetIndex = levels.indexOf(level);
  return targetIndex >= currentIndex;
};

export const logger = {
  debug: (msg: string, data?: LogData) => {
    if (shouldLog('debug')) console.debug(`[DEBUG] ${msg}`, data ?? '');
  },
  info: (msg: string, data?: LogData) => {
    if (shouldLog('info')) console.info(`[INFO] ${msg}`, data ?? '');
  },
  warn: (msg: string, data?: LogData) => {
    if (shouldLog('warn')) console.warn(`[WARN] ${msg}`, data ?? '');
  },
  error: (...args: [string, LogData?]) => {
    void args;
    console.error('[ERROR] Application error');
    reportAppError('E_FRONTEND_ERROR', 'app');
  },
};
