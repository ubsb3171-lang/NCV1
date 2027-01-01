// src/lib/utils/logger.ts
import { error as writeTauriError } from '@tauri-apps/plugin-log';
import { APP_CONFIG } from '$lib/config/config';

type LogData = unknown;
export type AppErrorCode = 'E_FRONTEND_ERROR' | 'E_UNCAUGHT_EXCEPTION' | 'E_UNHANDLED_REJECTION';
export type AppErrorModule = 'app' | 'window';

const reportedErrorObjects = new WeakSet<object>();
const safeErrorTypes = new Set([
  'AggregateError',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

export function reportAppError(code: AppErrorCode, module: AppErrorModule): void {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
  void writeTauriError(`${code}|${module}`).catch(() => {
    console.error('[ERROR] Local error log unavailable');
  });
}

export function reportAppErrorOnce(
  error: unknown,
  code: AppErrorCode,
  module: AppErrorModule,
): boolean {
  if ((typeof error === 'object' && error !== null) || typeof error === 'function') {
    if (reportedErrorObjects.has(error)) return false;
    reportedErrorObjects.add(error);
  }

  reportAppError(code, module);
  return true;
}

function safeErrorType(error: unknown): string | undefined {
  try {
    if (!(error instanceof Error)) return undefined;
    const ownName = Object.getOwnPropertyDescriptor(error, 'name');
    const name = ownName
      ? 'value' in ownName
        ? ownName.value
        : undefined
      : Object.getOwnPropertyDescriptor(Object.getPrototypeOf(error), 'name')?.value;
    return typeof name === 'string' && safeErrorTypes.has(name) ? name : 'Error';
  } catch {
    return undefined;
  }
}

export function logDevelopmentError(
  error: unknown,
  code: AppErrorCode,
  module: AppErrorModule,
): void {
  if (!import.meta.env.DEV) return;

  const type = safeErrorType(error);
  console.debug('[DEV] Application error', {
    code,
    source: module,
    ...(type ? { type } : {}),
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
    console.error('[ERROR] Application error');
    const error = args[1];
    if (reportAppErrorOnce(error, 'E_FRONTEND_ERROR', 'app')) {
      logDevelopmentError(error, 'E_FRONTEND_ERROR', 'app');
    }
  },
};
