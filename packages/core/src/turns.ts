import { setImmediate } from "node:timers";

/**
 * For a long loop: `const turn = turnTaker(); for (…) { …; const wait = turn(); if (wait) await wait; }`.
 * It answers a promise only when the loop held the process for `budgetMs`, so that waiting
 * requests are served in between and a short loop costs nothing.
 */
export function turnTaker(budgetMs = 10): () => Promise<void> | undefined {
  let since = performance.now();
  return () => {
    if (performance.now() - since < budgetMs) return;
    return new Promise((resolve) => {
      setImmediate(() => {
        since = performance.now();
        resolve();
      });
    });
  };
}
