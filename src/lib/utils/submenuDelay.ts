/**
 * Create a controlled timeout handler for submenu hover delay.
 * Usage:
 *   const submenuDelay = createSubmenuDelay(
 *     () => isSubMenuVisible = true,
 *     () => isSubMenuVisible = false,
 *     200
 *   );
 *   Then use submenuDelay.handleMouseEnter / handleMouseLeave in your component.
 */
export function createSubmenuDelay(onShow: () => void, onHide: () => void, delayMs: number = 1000) {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  return {
    handleMouseEnter: () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      timeoutId = null;
      onShow();
    },
    handleMouseLeave: () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        onHide();
        timeoutId = null;
      }, delayMs);
    },
    cleanup: () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    },
  };
}

export function dispatchSubmenuHoverTransition(
  previousElement: Element | null,
  nextElement: Element | null,
): void {
  const previousRegion = previousElement?.closest('.submenu-hover-region') ?? null;
  const nextRegion = nextElement?.closest('.submenu-hover-region') ?? null;
  if (previousRegion === nextRegion) return;

  if (previousRegion) {
    previousRegion.dispatchEvent(
      new MouseEvent('mouseleave', { bubbles: false, relatedTarget: nextElement }),
    );
    delete (previousRegion as HTMLElement).dataset.gestureHover;
  }
  if (nextRegion) {
    (nextRegion as HTMLElement).dataset.gestureHover = 'true';
    nextRegion.dispatchEvent(
      new MouseEvent('mouseenter', { bubbles: false, relatedTarget: previousElement }),
    );
  }
}
