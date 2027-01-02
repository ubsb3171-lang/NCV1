import { redirect } from '@sveltejs/kit';
import { devToolsAvailable } from '$lib/features/voice/services/devRecorder';

/** The offline VAD replay is a developer tool: release builds send visitors back to the app. */
export function load() {
  if (!devToolsAvailable()) redirect(307, '/');
}
