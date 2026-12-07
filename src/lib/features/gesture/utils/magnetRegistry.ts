// magnetRegistry.ts
// Magnetic cursor target registry with ResizeObserver-based rect caching.
// No DOM queries inside the hot path – rects are refreshed on mutation only.

export interface MagnetTarget {
  el: HTMLElement;
  rect: DOMRect;
}

let _targets: MagnetTarget[] = [];
let _observer: ResizeObserver | null = null;
let _mutationObserver: MutationObserver | null = null;
let _isInitialized = false;

function refreshAll() {
  _targets = Array.from(document.querySelectorAll<HTMLElement>('.gesture-hoverable')).map((el) => ({
    el,
    rect: el.getBoundingClientRect(),
  }));
}

/** Call once when the gesture engine starts. */
export function magnetRegistryInit(): void {
  if (_isInitialized || typeof document === 'undefined') return;
  _isInitialized = true;

  refreshAll();

  if (typeof ResizeObserver !== 'undefined') {
    _observer = new ResizeObserver(() => refreshAll());
    for (const el of document.querySelectorAll<HTMLElement>('.gesture-hoverable')) {
      _observer?.observe(el);
    }
  }

  if (typeof MutationObserver !== 'undefined') {
    _mutationObserver = new MutationObserver(() => {
      refreshAll();
      for (const el of document.querySelectorAll<HTMLElement>('.gesture-hoverable')) {
        _observer?.observe(el);
      }
    });

    _mutationObserver.observe(document.body, { childList: true, subtree: true });
  }

  window.addEventListener('pointerup', refreshAll);
  window.addEventListener('pointercancel', refreshAll);
  window.addEventListener('resize', refreshAll);
  document.addEventListener('scroll', refreshAll, true);
}

/** Call once when the gesture engine stops. */
export function magnetRegistryDispose(): void {
  if (!_isInitialized) return;
  _isInitialized = false;
  _observer?.disconnect();
  _observer = null;
  _mutationObserver?.disconnect();
  _mutationObserver = null;
  window.removeEventListener('pointerup', refreshAll);
  window.removeEventListener('pointercancel', refreshAll);
  window.removeEventListener('resize', refreshAll);
  document.removeEventListener('scroll', refreshAll, true);
  _targets = [];
}

/** Force a one-shot refresh (e.g. after a layout change). */
export function magnetRegistryRefresh(): void {
  refreshAll();
}

/** Returns the current snapshot of cached targets. Hot-path safe (no DOM queries). */
export function magnetRegistryTargets(): readonly MagnetTarget[] {
  return _targets;
}
