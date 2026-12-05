// src/lib/stores/authStore.svelte.ts
import { logger } from '$lib/utils/logger';

interface User {
  id: string;
  name: string;
  email?: string;
  role?: string;
}

class AuthStore {
  user = $state<User | null>(null);
  token = $state<string | null>(null);
  isAuthenticated = $state(false);
  isLoading = $state(false);

  /**
   * Placeholder login – later connect to real backend.
   */
  async login(username: string, password: string): Promise<boolean> {
    this.isLoading = true;
    logger.info('Login attempt', { username, hasPassword: !!password });

    try {
      // TODO: Replace with actual API call (HTTP / Tauri)
      // const response = await httpClient.post<{ user: User; token: string }>('/auth/login', { username, password });

      // Mock for now
      await new Promise((r) => setTimeout(r, 300));
      const mockUser: User = { id: 'ceo-1', name: 'CEO', role: 'admin' };
      const mockToken = 'mock-jwt-token-123';

      this.user = mockUser;
      this.token = mockToken;
      this.isAuthenticated = true;

      logger.info('Login successful', { user: mockUser.name });
      return true;
    } catch (error) {
      logger.error('Login failed', error);
      return false;
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Clear auth state.
   */
  logout() {
    this.user = null;
    this.token = null;
    this.isAuthenticated = false;
    logger.info('User logged out');
  }

  /**
   * Check local token validity (placeholder).
   * Later: validate JWT expiry or call backend.
   */
  async checkAuth(): Promise<boolean> {
    // TODO: Implement token validation
    return this.isAuthenticated;
  }
}

export const authState = new AuthStore();
