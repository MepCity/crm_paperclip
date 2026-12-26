import { expect, type Locator } from "@playwright/test";

/** Waits until the code of the page has taken over an element the server drew. */
export async function untilTakenOver(locator: Locator) {
  await expect
    .poll(() =>
      locator.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactFiber$"))),
    )
    .toBe(true);
}
