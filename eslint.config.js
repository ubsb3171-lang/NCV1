// eslint.config.js
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsparser from '@typescript-eslint/parser';
import svelteParser from 'svelte-eslint-parser';

export default [
  // Ignore patterns
  {
    ignores: [
      'node_modules',
      '.svelte-kit',
      'build',
      'package',
      'static',
      'src-tauri/target',
      '*.config.js',
      '*.config.ts',
    ],
  },
  // TypeScript base config
  {
    files: ['**/*.ts'],
    languageOptions: {
      parser: tsparser,
      parserOptions: {
        sourceType: 'module',
      },
    },
    plugins: { '@typescript-eslint': tseslint },
    rules: {
      ...tseslint.configs['recommended'].rules,
      '@typescript-eslint/no-unused-vars': 'warn',
      '@typescript-eslint/explicit-function-return-type': 'off',
    },
  },
  // Svelte files
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parser: svelteParser,
      parserOptions: {
        parser: tsparser,
      },
    },
    plugins: { svelte },
    rules: {
      ...svelte.configs.recommended.rules,
      'svelte/no-at-html-tags': 'off',
    },
  },
  // Prettier compatibility (must be last)
  prettier,
];
