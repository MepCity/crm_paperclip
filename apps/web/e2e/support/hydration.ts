import { expect, type Locator, type Page, type Request } from "@playwright/test";

/** Waits until the code of the page has taken over an element the server drew. */
export async function untilTakenOver(locator: Locator) {
  await expect
    .poll(() =>
      locator.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactFiber$"))),
    )
    .toBe(true);
}

/**
 * The code of the page runs at `part`, and nothing has been asked for a second since. The
 * browser's own "networkidle" can come before the code: a busy machine takes longer than its
 * half second to start it.
 */
export async function untilSettled(page: Page, part: Locator) {
  await untilTakenOver(part);
  const open = new Set<Request>();
  let last = Date.now();
  const started = (request: Request) => {
    open.add(request);
    last = Date.now();
  };
  const ended = (request: Request) => {
    open.delete(request);
    last = Date.now();
  };
  page.on("request", started);
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  try {
    await expect.poll(() => open.size === 0 && Date.now() - last > 1_000).toBe(true);
    await page.waitForLoadState("networkidle");
  } finally {
    page.off("request", started);
    page.off("requestfinished", ended);
    page.off("requestfailed", ended);
  }
}
