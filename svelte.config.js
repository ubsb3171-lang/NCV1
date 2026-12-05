import nodeAdapter from '@sveltejs/adapter-node';
import staticAdapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Tauri v2 CLI sets TAURI_ENV_PLATFORM (not TAURI_ENV / TAURI_PLATFORM, which were v1)
const isTauri =
  !!process.env.TAURI_ENV_PLATFORM || !!process.env.TAURI_ENV || !!process.env.TAURI_PLATFORM;

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: isTauri ? staticAdapter({ fallback: 'index.html', strict: false }) : nodeAdapter(),
  },
};

export default config;
