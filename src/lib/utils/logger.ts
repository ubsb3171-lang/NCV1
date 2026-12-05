// src/lib/utils/logger.ts
import { APP_CONFIG } from '$lib/config/config';

type LogData = unknown;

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
  error: (msg: string, error?: LogData) => {
    // Error တွေကို အမြဲတမ်း ပြသပါ (Production မှာလည်း Error Tracking အတွက်)
    console.error(`[ERROR] ${msg}`, error ?? '');
  },
};
