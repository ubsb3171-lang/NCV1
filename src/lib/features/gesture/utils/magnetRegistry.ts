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

function refreshAll() {
  _targets = Array.from(document.querySelectorAll<HTMLElement>('.gesture-hoverable')).map(
    (el) => ({ el, rect: el.getBoundingClientRect() }),
  );
}

/** Call once when the gesture engine starts. */
export function magnetRegistryInit(): void {
  if (_observer) return;
  if (typeof ResizeObserver === 'undefined') return; // jsdom / test env

  refreshAll();

  // Re-cache when any gesture-hoverable element resizes.
  _observer = new ResizeObserver(() => refreshAll());

  // Re-scan when elements are added/removed from the DOM.
  _mutationObserver = new MutationObserver(() => {
    refreshAll();
    // Watch newly added .gesture-hoverable elements.
    for (const el of document.querySelectorAll<HTMLElement>('.gesture-hoverable')) {
      _observer?.observe(el);
    }
  });

  for (const el of document.querySelectorAll<HTMLElement>('.gesture-hoverable')) {
    _observer.observe(el);
  }

  _mutationObserver.observe(document.body, { childList: true, subtree: true });
}

/** Call once when the gesture engine stops. */
export function magnetRegistryDispose(): void {
  _observer?.disconnect();
  _observer = null;
  _mutationObserver?.disconnect();
  _mutationObserver = null;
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
