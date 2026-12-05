import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  define: {
    __NOVA_GESTURE_WEB_TAB_SPIKE__: JSON.stringify(
      process.env.NOVA_GESTURE_WEB_TAB_SPIKE === '1',
    ),
  },
  // middleware တွေအကုန်ဖြုတ်ပြီး sveltekit() တစ်ခုပဲထားပါမယ်
  plugins: [sveltekit()],

  optimizeDeps: {
    exclude: ['@mediapipe/tasks-vision'],
  },

  clearScreen: false,
  server: {
    port: process.env.PORT ? parseInt(process.env.PORT) : 1420,
    strictPort: !process.env.PORT,
    host: host || '0.0.0.0',
    allowedHosts: true,
    hmr: host
      ? { protocol: 'ws', host, port: 1421 }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});