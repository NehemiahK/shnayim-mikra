/**
 * Deciding *whether* to scroll, kept separate from actually scrolling.
 *
 * The rule that makes auto-scroll tolerable is that it should almost never
 * fire. Reading down a verse, the thing you need to see next is already on
 * screen, so the page must stay perfectly still; only when the next reading
 * would be off-screen (or jammed under the sticky header) is moving the
 * viewport the helpful thing to do.
 */

export interface Bounds {
  top: number;
  bottom: number;
}

export interface ElementBox {
  top: number;
  bottom: number;
  height: number;
}

/**
 * How far the page must scroll to bring `box` into the comfortable band, or
 * `0` when it is already there and nothing should move.
 *
 * A positive result scrolls down, negative scrolls up — both are relative to
 * the current position, so the caller can hand this straight to `scrollBy`.
 */
export function scrollDelta(box: ElementBox, view: Bounds): number {
  const usable = view.bottom - view.top;

  if (box.height > usable) {
    // Taller than the band it would have to fit in — asking for it to sit
    // fully inside is impossible, so it counts as visible whenever it covers
    // the band. Otherwise align its top and let the reader scroll on.
    if (box.top <= view.top && box.bottom >= view.bottom) return 0;
  } else if (box.top >= view.top && box.bottom <= view.bottom) {
    return 0;
  }

  return box.top - view.top;
}

/** Space left below the header, and above the bottom edge, when scrolling. */
const TOP_GAP = 12;
const BOTTOM_GAP = 16;

/**
 * Bring an element into view if — and only if — it is not already comfortably
 * visible below the sticky header.
 */
export function revealElement(el: HTMLElement, header: HTMLElement | null): void {
  const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
  const view: Bounds = {
    top: headerBottom + TOP_GAP,
    bottom: window.innerHeight - BOTTOM_GAP,
  };

  const rect = el.getBoundingClientRect();
  const delta = scrollDelta({ top: rect.top, bottom: rect.bottom, height: rect.height }, view);
  if (delta === 0) return;

  // Instant, not smooth, and this is load-bearing rather than a style choice.
  // A smooth scroll animates over ~300-500ms; a reader pressing faster than
  // that measures a still-moving page, computes a delta against a stale
  // position, and issues another scroll on top of the first. Measured at a
  // 120ms press rate that compounded into scrolling on 38 of 40 presses
  // instead of the intended once-per-verse. Instant lands exactly, so the
  // next measurement is always accurate no matter how fast the presses come.
  // The distances involved are one verse at a time, where the animation adds
  // little anyway.
  window.scrollBy({ top: delta, behavior: 'instant' });
}

/**
 * Scroll `el` to just below the sticky header, whether or not it is already
 * in view — the counterpart to `revealElement` for navigation the reader
 * explicitly asked for.
 *
 * `scroll-margin-top` on the cards can't do this job: the header's height
 * depends on what it is showing (the keyboard hint only appears for a
 * physical keyboard, and the aliyah navigator wraps a parsha name in for a
 * double week), so a fixed margin either hides the top of the target or
 * leaves a gap. Measuring the header instead is always right.
 *
 * Its *height* rather than where it is now, because it is `sticky top-0`:
 * after a jump it is pinned to the top of the viewport, however far down the
 * page it is sitting at the moment the reader taps. From the very top of a
 * parsha it has not stuck yet — it is still below the app bar — and measuring
 * it there would land the jump short by exactly the app bar's height, leaving
 * the verse tucked behind the header once it does stick.
 */
export function scrollToElement(el: HTMLElement, header: HTMLElement | null): void {
  const headerHeight = header ? header.getBoundingClientRect().height : 0;
  const delta = el.getBoundingClientRect().top - (headerHeight + TOP_GAP);
  if (delta === 0) return;
  window.scrollBy({ top: delta, behavior: 'instant' });
}
