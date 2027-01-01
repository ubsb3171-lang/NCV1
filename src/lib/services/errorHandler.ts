// src/lib/services/errorHandler.ts
import { logDevelopmentError, logger, reportAppErrorOnce } from '$lib/utils/logger';

/**
 * Centralized error handler for the entire application.
 * Catches unhandled errors and logs them appropriately.
 */
export function initGlobalErrorHandler() {
  if (typeof window === 'undefined') return;

  // Catch uncaught exceptions
  window.onerror = (_message, _source, _line, _column, error) => {
    if (reportAppErrorOnce(error, 'E_UNCAUGHT_EXCEPTION', 'window')) {
      logDevelopmentError(error, 'E_UNCAUGHT_EXCEPTION', 'window');
    }
    window.dispatchEvent(new Event('nova-global-error'));
    // Return true to prevent default browser error handler (optional)
    return true;
  };

  // Catch unhandled promise rejections
  window.onunhandledrejection = (event) => {
    if (reportAppErrorOnce(event.reason, 'E_UNHANDLED_REJECTION', 'window')) {
      logDevelopmentError(event.reason, 'E_UNHANDLED_REJECTION', 'window');
    }
    window.dispatchEvent(new Event('nova-global-error'));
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
