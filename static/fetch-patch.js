/**
 * fetch-patch.js
 *
 * Prevents Tauri's IPC layer from silently replacing window.fetch with its
 * own implementation. The Gemini SDK (@google/genai) and other code rely on
 * the browser-native fetch; if Tauri overwrites it, outgoing HTTPS requests
 * to generativelanguage.googleapis.com break.
 *
 * This script must load before any other scripts (including Tauri's IPC
 * bootstrap) so the defineProperty guard is in place first.
 *
 * Security note: This file is loaded via <script src="…"> and is covered
 * by the CSP directive `script-src 'self'`.  No inline script is needed.
 */
(function () {
  try {
    var currentFetch = window.fetch;
    Object.defineProperty(window, 'fetch', {
      get: function () {
        return currentFetch;
      },
      set: function (v) {
        currentFetch = v;
      },
      configurable: true,
      enumerable: true,
    });
  } catch (e) {
    try {
      var currentFetch = window.fetch;
      Object.defineProperty(Window.prototype, 'fetch', {
        get: function () {
          return currentFetch;
        },
        set: function (v) {
          currentFetch = v;
        },
        configurable: true,
        enumerable: true,
      });
    } catch (err) {
      console.warn('Unable to patch window.fetch setter:', err);
    }
  }
})();
