/**
 * Unit tests for AuthStore (authStore.svelte.ts)
 *
 * Verifies auth state transitions:
 * - Login sets user data, token, and isAuthenticated
 * - Logout clears all auth state
 * - checkAuth returns current auth status
 * - Loading state during async login
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the logger to prevent console noise during tests
vi.mock('$lib/utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import { authState } from '$lib/features/auth/stores/authStore.svelte';

describe('AuthStore', () => {
  beforeEach(() => {
    // Ensure clean state before each test
    authState.logout();
    vi.clearAllMocks();
  });

  describe('initial state', () => {
    it('should start unauthenticated with no user', () => {
      expect(authState.isAuthenticated).toBe(false);
      expect(authState.user).toBeNull();
      expect(authState.token).toBeNull();
      expect(authState.isLoading).toBe(false);
    });
  });

  describe('login', () => {
    it('should set isAuthenticated to true and store user data on success', async () => {
      const result = await authState.login('admin', 'password123');

      expect(result).toBe(true);
      expect(authState.isAuthenticated).toBe(true);
      expect(authState.user).not.toBeNull();
      expect(authState.user?.name).toBe('CEO');
      expect(authState.user?.id).toBe('ceo-1');
      expect(authState.user?.role).toBe('admin');
    });

    it('should store a token on successful login', async () => {
      await authState.login('admin', 'password');

      expect(authState.token).not.toBeNull();
      expect(authState.token).toBe('mock-jwt-token-123');
    });

    it('should set isLoading during the login process', async () => {
      // Start login but check mid-flight
      const promise = authState.login('admin', 'pass');

      // isLoading should be true during the async operation
      // (the mock has a 300ms delay via setTimeout)
      expect(authState.isLoading).toBe(true);

      await promise;

      // After completion, isLoading should be false
      expect(authState.isLoading).toBe(false);
    });
  });

  describe('logout', () => {
    it('should clear all auth state', async () => {
      // Arrange: log in first
      await authState.login('admin', 'password');
      expect(authState.isAuthenticated).toBe(true);

      // Act
      authState.logout();

      // Assert
      expect(authState.isAuthenticated).toBe(false);
      expect(authState.user).toBeNull();
      expect(authState.token).toBeNull();
    });

    it('should be safe to call when already logged out', () => {
      // Should not throw
      expect(() => authState.logout()).not.toThrow();
      expect(authState.isAuthenticated).toBe(false);
    });
  });

  describe('checkAuth', () => {
    it('should return false when not authenticated', async () => {
      const result = await authState.checkAuth();
      expect(result).toBe(false);
    });

    it('should return true when authenticated', async () => {
      await authState.login('admin', 'password');

      const result = await authState.checkAuth();
      expect(result).toBe(true);
    });

    it('should return false after logout', async () => {
      await authState.login('admin', 'password');
      authState.logout();

      const result = await authState.checkAuth();
      expect(result).toBe(false);
    });
  });
});
