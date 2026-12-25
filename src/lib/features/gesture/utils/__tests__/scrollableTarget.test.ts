import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findScrollableTarget,
  findScrollableTargetAtPoint,
  isVerticallyScrollableElement,
  scrollElementVertically,
} from '../scrollableTarget';

function setVerticalMetrics(el: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
}

describe('scrollableTarget', () => {
  const originalElementFromPoint = document.elementFromPoint;
  const originalElementsFromPoint = document.elementsFromPoint;

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    if (originalElementFromPoint) {
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: originalElementFromPoint,
      });
    } else {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
    if (originalElementsFromPoint) {
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: originalElementsFromPoint,
      });
    } else {
      Reflect.deleteProperty(document, 'elementsFromPoint');
    }
  });

  it('walks up from a child element to the nearest overflowing auto/scroll container', () => {
    const outerHidden = document.createElement('div');
    outerHidden.style.overflowY = 'hidden';
    setVerticalMetrics(outerHidden, 500, 200);

    const feed = document.createElement('div');
    feed.style.overflowY = 'auto';
    setVerticalMetrics(feed, 600, 200);

    const innerChild = document.createElement('p');
    feed.append(innerChild);
    outerHidden.append(feed);
    document.body.append(outerHidden);

    expect(findScrollableTarget(innerChild)).toBe(feed);
  });

  it('ignores overflow-hidden containers and non-overflowing containers', () => {
    const hidden = document.createElement('div');
    hidden.style.overflowY = 'hidden';
    setVerticalMetrics(hidden, 500, 200);

    const shortAuto = document.createElement('div');
    shortAuto.style.overflowY = 'auto';
    setVerticalMetrics(shortAuto, 200, 200);

    const child = document.createElement('span');
    shortAuto.append(child);
    hidden.append(shortAuto);
    document.body.append(hidden);

    expect(isVerticallyScrollableElement(hidden)).toBe(false);
    expect(isVerticallyScrollableElement(shortAuto)).toBe(false);
    expect(findScrollableTarget(child)).toBeNull();
  });

  it('supports data-gesture-scroll markers when overflowing and resolves by screen coordinates', () => {
    const panel = document.createElement('div');
    panel.dataset.gestureScroll = '';
    setVerticalMetrics(panel, 400, 150);
    const child = document.createElement('div');
    panel.append(child);
    document.body.append(panel);

    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => child,
    });

    expect(findScrollableTargetAtPoint(120, 240)).toBe(panel);
  });

  it('scrolls via scrollBy when present or clamps scrollTop and emits a scroll event', () => {
    const elWithScrollBy = document.createElement('div');
    const scrollByMock = vi.fn();
    Object.defineProperty(elWithScrollBy, 'scrollBy', {
      configurable: true,
      value: scrollByMock,
    });
    scrollElementVertically(elWithScrollBy, -24);
    expect(scrollByMock).toHaveBeenCalledWith({ top: -24, behavior: 'instant' });

    const fallbackEl = document.createElement('div');
    Object.defineProperty(fallbackEl, 'scrollBy', {
      configurable: true,
      value: undefined,
    });
    setVerticalMetrics(fallbackEl, 500, 200);
    fallbackEl.scrollTop = 100;
    const onScroll = vi.fn();
    fallbackEl.addEventListener('scroll', onScroll);

    scrollElementVertically(fallbackEl, -40);
    expect(fallbackEl.scrollTop).toBe(60);
    expect(onScroll).toHaveBeenCalledTimes(1);

    scrollElementVertically(fallbackEl, 500);
    expect(fallbackEl.scrollTop).toBe(300);
    expect(onScroll).toHaveBeenCalledTimes(2);
  });

  it('finds a scrollable feed behind sibling overlay buttons or resize handles on the same window', () => {
    const windowWrapper = document.createElement('div');
    windowWrapper.dataset.draggable = '';
    const feedWrap = document.createElement('div');
    const feed = document.createElement('div');
    feed.style.overflowY = 'auto';
    setVerticalMetrics(feed, 700, 200);
    const scrollToBottomBtn = document.createElement('button');
    const resizeHandle = document.createElement('button');
    feedWrap.append(feed, scrollToBottomBtn);
    windowWrapper.append(feedWrap, resizeHandle);
    document.body.append(windowWrapper);

    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [scrollToBottomBtn, feedWrap, feed, windowWrapper, document.body],
    });
    expect(findScrollableTargetAtPoint(100, 100)).toBe(feed);

    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [resizeHandle, feed, windowWrapper, document.body],
    });
    expect(findScrollableTargetAtPoint(100, 100)).toBe(feed);
  });

  it('does not scroll a background window obscured by another window or a flipped front face', () => {
    const backWindow = document.createElement('div');
    backWindow.dataset.draggable = '';
    const backFeed = document.createElement('div');
    backFeed.style.overflowY = 'auto';
    setVerticalMetrics(backFeed, 700, 200);
    backWindow.append(backFeed);

    const frontWindow = document.createElement('div');
    frontWindow.dataset.draggable = '';
    const frontHeader = document.createElement('div');
    frontWindow.append(frontHeader);
    document.body.append(backWindow, frontWindow);

    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [frontHeader, frontWindow, backFeed, backWindow, document.body],
    });
    expect(findScrollableTargetAtPoint(50, 50)).toBeNull();

    const flippedInner = document.createElement('div');
    flippedInner.className = 'chat-window-inner flipped';
    const frontFace = document.createElement('div');
    frontFace.className = 'front-face';
    const hiddenFeed = document.createElement('div');
    hiddenFeed.style.overflowY = 'auto';
    setVerticalMetrics(hiddenFeed, 700, 200);
    frontFace.append(hiddenFeed);
    flippedInner.append(frontFace);
    document.body.append(flippedInner);

    expect(isVerticallyScrollableElement(hiddenFeed)).toBe(false);
  });
});
