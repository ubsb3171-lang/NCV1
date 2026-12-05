export type GestureCursorShape = 'arrow' | 'pointer' | 'text' | 'grab' | 'grabbing' | 'not-allowed';

export function getAuthorCursorShapeAtPoint(x: number, y: number): GestureCursorShape {
  const root = document.documentElement;
  const previousSource = root.dataset.pointerSource;
  root.dataset.pointerSource = 'mouse';

  try {
    const element = document.elementFromPoint(x, y);
    const cursor = element ? getComputedStyle(element).cursor : 'auto';
    switch (cursor) {
      case 'pointer':
        return 'pointer';
      case 'text':
      case 'vertical-text':
        return 'text';
      case 'grab':
        return 'grab';
      case 'grabbing':
        return 'grabbing';
      case 'not-allowed':
      case 'no-drop':
        return 'not-allowed';
      default:
        return 'arrow';
    }
  } finally {
    if (previousSource === undefined) {
      delete root.dataset.pointerSource;
    } else {
      root.dataset.pointerSource = previousSource;
    }
  }
}
