import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ reportAppError: vi.fn() }));

vi.mock('$lib/utils/logger', () => ({
  logger: { error: vi.fn() },
  reportAppError: mocks.reportAppError,
}));

import { initGlobalErrorHandler } from '../errorHandler';

describe('global error handler', () => {
  afterEach(() => {
    window.onerror = null;
    window.onunhandledrejection = null;
    mocks.reportAppError.mockClear();
  });

  it('records only a fixed event code and dispatches a generic user notice', () => {
    const notice = vi.fn();
    window.addEventListener('nova-global-error', notice);
    initGlobalErrorHandler();

    window.onerror?.('private transcript', 'private-source', 1, 1, new Error('private key'));

    expect(mocks.reportAppError).toHaveBeenCalledWith('E_UNCAUGHT_EXCEPTION', 'window');
    expect(notice).toHaveBeenCalledTimes(1);
    window.removeEventListener('nova-global-error', notice);
  });

  it('does the same for unhandled promise rejections', () => {
    const event = new Event('unhandledrejection') as PromiseRejectionEvent;
    Object.defineProperty(event, 'reason', { value: 'private transcript' });
    const preventDefault = vi.spyOn(event, 'preventDefault');
    initGlobalErrorHandler();

    window.onunhandledrejection?.(event);

    expect(mocks.reportAppError).toHaveBeenCalledWith('E_UNHANDLED_REJECTION', 'window');
    expect(preventDefault).toHaveBeenCalled();
  });
});
