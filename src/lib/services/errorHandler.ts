// src/lib/services/errorHandler.ts
import { logger } from '$lib/utils/logger';

/**
 * Centralized error handler for the entire application.
 * Catches unhandled errors and logs them appropriately.
 */
export function initGlobalErrorHandler() {
  if (typeof window === 'undefined') return;

  // Catch uncaught exceptions
  window.onerror = (message, source, lineno, colno, error) => {
    logger.error(`Uncaught Exception: ${message}`, {
      source,
      lineno,
      colno,
      error: error?.stack ?? error,
    });
    // Return true to prevent default browser error handler (optional)
    return true;
  };

  // Catch unhandled promise rejections
  window.onunhandledrejection = (event) => {
    logger.error('Unhandled Promise Rejection', {
      reason: event.reason?.message ?? event.reason,
      stack: event.reason?.stack,
    });
    // Prevent default console error
    event.preventDefault();
  };
}

/**
 * Wrapper for async operations to catch and log errors.
 */
export async function withErrorLogging<T>(
  fn: () => Promise<T>,
  context: string,
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (error) {
    logger.error(`Error in ${context}`, error);
    return undefined;
  }
}
