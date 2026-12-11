import { defineConfig } from 'vitest/config';
import { sveltekit } from '@sveltejs/kit/vite';
import path from 'path';

export default defineConfig({
  plugins: [sveltekit()],

  // Svelte components must resolve to the client (browser) build so they can be mounted in jsdom.
  resolve: { conditions: ['browser'] },

  test: {
    // Use jsdom for DOM APIs needed by Svelte component tests
    environment: 'jsdom',

    // Include test files co-located with source
    include: ['src/**/*.{test,spec}.{js,ts}'],

    // Exclude E2E tests (handled by Playwright)
    exclude: ['e2e/**', 'node_modules/**'],

    // Setup files for custom matchers (@testing-library/jest-dom)
    setupFiles: ['./vitest.setup.ts'],

    // Resolve SvelteKit aliases
    alias: {
      $lib: path.resolve('./src/lib'),
      $app: path.resolve('./.svelte-kit/runtime/app'),
    },

    // Coverage configuration
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/lib/**/*.{ts,svelte}'],
      exclude: [
        'src/lib/types/**',
        'src/lib/**/tests/**',
        'src/lib/**/__tests__/**',
        'src/lib/**/*.test.ts',
      ],
    },

    // Globals for cleaner test syntax (describe, it, expect)
    globals: true,
  },
});
