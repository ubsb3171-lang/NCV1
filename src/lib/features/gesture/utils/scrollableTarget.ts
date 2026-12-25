const SCROLLABLE_OVERFLOW_VALUES = new Set(['auto', 'scroll', 'overlay']);
const SURFACE_SELECTOR = '[data-draggable], .gesture-preview-box, .onboarding-overlay';

function isElementHiddenForScroll(element: HTMLElement): boolean {
  if (getComputedStyle(element).visibility === 'hidden') return true;
  const frontFace = element.closest('.front-face');
  if (frontFace?.closest('.chat-window-inner.flipped')) return true;
  return false;
}

/**
 * Returns true when an element has vertical overflow and allows vertical scrolling
 * (via CSS overflow-y auto/scroll/overlay or an explicit data-gesture-scroll marker).
 */
export function isVerticallyScrollableElement(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element.scrollHeight <= element.clientHeight) return false;
  if (isElementHiddenForScroll(element)) return false;
  if (element.hasAttribute('data-gesture-scroll')) return true;

  const { overflowY } = getComputedStyle(element);
  return SCROLLABLE_OVERFLOW_VALUES.has(overflowY);
}

/** Walks up from `startElement` (optionally bounded by `boundary`) to find a scrollable container. */
export function findScrollableTarget(
  startElement: Element | null,
  boundary: Element | null = null,
): HTMLElement | null {
  let current: Element | null = startElement;
  while (current) {
    if (boundary && current !== boundary && !boundary.contains(current)) {
      break;
    }
    if (isVerticallyScrollableElement(current)) {
      return current;
    }
    if (current === boundary) break;
    current = current.parentElement;
  }
  return null;
}

function getElementsAtPoint(x: number, y: number): Element[] {
  const topEl =
    typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
  if (typeof document.elementsFromPoint === 'function') {
    const elements = document.elementsFromPoint(x, y);
    if (elements.length > 0) {
      if (topEl && !elements.includes(topEl)) {
        return [topEl, ...elements];
      }
      return elements;
    }
  }
  return topEl ? [topEl] : [];
}

/**
 * Finds the nearest vertically scrollable container under screen coordinates `(x, y)`,
 * inspecting stacked elements within the same window surface so buttons or overlays
 * (like scroll-to-bottom or resize handles) above a scrollable container still scroll it.
 */
export function findScrollableTargetAtPoint(x: number, y: number): HTMLElement | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const elements = getElementsAtPoint(x, y);
  if (elements.length === 0) return null;

  const topElement = elements[0];
  const topSurface = topElement.closest(SURFACE_SELECTOR);

  for (const el of elements) {
    if (topSurface && !topSurface.contains(el) && !el.contains(topSurface)) {
      continue;
    }
    const scrollable = findScrollableTarget(el, topSurface);
    if (scrollable) return scrollable;
  }
  return null;
}

/** Scrolls a container vertically by `deltaY` pixels, clamping when `scrollBy` is unavailable. */
export function scrollElementVertically(target: HTMLElement, deltaY: number): void {
  if (!Number.isFinite(deltaY) || deltaY === 0) return;
  if (typeof target.scrollBy === 'function') {
    target.scrollBy({ top: deltaY, behavior: 'instant' });
    return;
  }
  const maxScrollTop = Math.max(0, target.scrollHeight - target.clientHeight);
  const nextScrollTop = Math.max(0, Math.min(maxScrollTop, target.scrollTop + deltaY));
  if (nextScrollTop !== target.scrollTop) {
    target.scrollTop = nextScrollTop;
    target.dispatchEvent(new Event('scroll'));
  }
}
