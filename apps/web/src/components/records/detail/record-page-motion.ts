export function recordMotionAllowed() {
  return (
    document.documentElement.dataset.motion !== "minimum" &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

function duration(element: Element, token: string) {
  const value = getComputedStyle(element).getPropertyValue(token).trim();
  return (Number.parseFloat(value) || 0) * (value.endsWith("ms") ? 1 : 1000);
}

/** How long a card stays in place while the cards above it still load and grow. */
const FOLLOW_MS = 10_000;

/**
 * Scroll to `topOf()`, asked again on the way and for a while after the arrival, because the cards
 * above the target may still grow. `onSettled` runs after each move of its own; only the first one
 * is the arrival. The returned function stops everything.
 */
export function scrollRecord(
  scroller: HTMLElement,
  topOf: () => number,
  onSettled: (arrival: boolean) => void,
) {
  const time = duration(scroller, "--duration-record-scroll");
  const end = () => Math.max(0, Math.min(topOf(), scroller.scrollHeight - scroller.clientHeight));
  let frame = 0;
  let timeout = 0;
  let growth: ResizeObserver | undefined;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(timeout);
    growth?.disconnect();
  };
  function arrive() {
    onSettled(true);
    if (typeof ResizeObserver === "undefined") return;
    growth = new ResizeObserver(() => {
      const top = end();
      if (Math.abs(top - scroller.scrollTop) < 1) return;
      scroller.scrollTop = top;
      onSettled(false);
    });
    for (const child of scroller.children) growth.observe(child);
    timeout = window.setTimeout(stop, FOLLOW_MS);
  }

  if (!recordMotionAllowed() || time === 0) {
    scroller.scrollTop = topOf();
    arrive();
    return stop;
  }

  const start = scroller.scrollTop;
  if (start === end()) {
    arrive();
    return stop;
  }

  const started = performance.now();
  frame = requestAnimationFrame(step);
  function step(now: number) {
    const progress = recordMotionAllowed() ? Math.max(0, Math.min(1, (now - started) / time)) : 1;
    const eased = progress * progress * (3 - 2 * progress);
    scroller.scrollTop = start + (end() - start) * eased;
    if (progress < 1) frame = requestAnimationFrame(step);
    else arrive();
  }
  return stop;
}

export function highlightRelatedHeading(target: HTMLElement) {
  const heading = target.querySelector<HTMLElement>("h2, h3, h4, [role=heading]");
  if (!heading) return;
  // Reading the durations also commits any removal before a repeated highlight starts.
  const hold = duration(heading, "--duration-record-related-highlight");
  const fade = duration(heading, "--duration-record-related-highlight-fade");
  heading.dataset.recordRelatedHighlight = "";
  const clear = () => delete heading.dataset.recordRelatedHighlight;
  const timeout = window.setTimeout(clear, hold + fade);
  return () => {
    window.clearTimeout(timeout);
    clear();
  };
}

export function observeRelatedEmptyStates(scroller: HTMLElement) {
  if (typeof IntersectionObserver === "undefined") return;
  const seen = new WeakSet<Element>();
  const pending = new Set<HTMLElement>();
  const intersection = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !(target instanceof HTMLElement) || !pending.delete(target))
          continue;
        seen.add(target);
        intersection.unobserve(target);
        // The first paint of a page stays still, including cards that finish loading at the top.
        if (scroller.scrollTop > 0 && recordMotionAllowed()) target.dataset.recordEmptyEntered = "";
      }
    },
    { root: scroller },
  );
  function observeEmptyStates() {
    for (const empty of pending) {
      if (scroller.contains(empty) && empty.dataset.part === "empty") continue;
      intersection.unobserve(empty);
      pending.delete(empty);
    }
    for (const empty of scroller.querySelectorAll<HTMLElement>(
      '[data-related-cards-container] [data-part="empty"]',
    )) {
      if (seen.has(empty) || pending.has(empty)) continue;
      intersection.observe(empty);
      pending.add(empty);
    }
  }
  const changes = new MutationObserver(observeEmptyStates);
  changes.observe(scroller, { childList: true, subtree: true, attributeFilter: ["data-part"] });
  observeEmptyStates();
  return () => {
    intersection.disconnect();
    changes.disconnect();
  };
}
