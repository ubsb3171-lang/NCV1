// src/lib/services/httpClient.ts
import { APP_CONFIG } from '$lib/config/config';
import { logger } from '$lib/utils/logger';
import { z } from 'zod';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

interface RequestOptions<TBody = unknown> {
  method?: HttpMethod;
  body?: TBody;
  headers?: Record<string, string>;
  timeoutMs?: number;
  schema?: z.ZodSchema; // optional Zod validation
}

/**
 * Centralized HTTP client.
 * Uses fetch with base URL from config, timeout support, and Zod validation.
 */
async function request<TResponse = unknown>(
  endpoint: string,
  options: RequestOptions = {},
): Promise<TResponse> {
  const {
    method = 'GET',
    body,
    headers = {},
    timeoutMs = APP_CONFIG.timeoutMs ?? 15000,
    schema,
  } = options;

  const url = `${APP_CONFIG.apiBaseUrl}${endpoint}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const fetchOptions: RequestInit = {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    signal: controller.signal,
    body: body ? JSON.stringify(body) : undefined,
  };

  logger.info(`HTTP ${method} ${url}`, { body });

  try {
    const response = await fetch(url, fetchOptions);
    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }

    const data = await response.json();

    // Zod validation if schema provided
    if (schema) {
      const parsed = schema.safeParse(data);
      if (!parsed.success) {
        logger.error('HTTP response validation failed', parsed.error);
        throw new Error('Malformed response from server');
      }
      return parsed.data as TResponse;
    }

    return data as TResponse;
  } catch (error) {
    clearTimeout(timeoutId);

    if (error instanceof DOMException && error.name === 'AbortError') {
      logger.error(`Request timeout for ${url}`);
      throw new Error('Request timed out');
    }

    logger.error(`HTTP request failed: ${url}`, error);
    throw error;
  }
}

export const httpClient = {
  get: <T>(endpoint: string, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(endpoint, { ...opts, method: 'GET' }),

  post: <T>(endpoint: string, body?: unknown, opts?: Omit<RequestOptions, 'method'>) =>
    request<T>(endpoint, { ...opts, method: 'POST', body }),

  put: <T>(endpoint: string, body?: unknown, opts?: Omit<RequestOptions, 'method'>) =>
    request<T>(endpoint, { ...opts, method: 'PUT', body }),

  delete: <T>(endpoint: string, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(endpoint, { ...opts, method: 'DELETE' }),
};
