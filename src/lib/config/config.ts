// src/lib/config.ts

/**
 * Application-wide configuration.
 * Values are loaded from environment variables with fallback defaults.
 */
export const APP_CONFIG = {
  /**
   * API base URL for HTTP requests (if using a cloud backend).
   */
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? 'https://api.example.com',

  /**
   * Enable mock mode – uses setTimeout simulation instead of real backend calls.
   */
  mockMode: false,

  /**
   * Log level: 'debug' | 'info' | 'warn' | 'error'
   */
  logLevel: (import.meta.env.VITE_LOG_LEVEL ?? 'info') as 'debug' | 'info' | 'warn' | 'error',

  /**
   * Request timeout in milliseconds.
   * Default is 15000 (15 seconds).
   */
  timeoutMs: Number(import.meta.env.VITE_REQUEST_TIMEOUT) || 15000,
} as const;
