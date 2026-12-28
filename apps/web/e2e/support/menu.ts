import type { Locator, Page } from "@playwright/test";
import { expect } from "./test";

/** Closes the open menu with the key and sees it go. */
export async function closeMenu(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** Lets the overlay finish moving before taking a screenshot or measuring its position. */
export async function waitForOverlayMotion(overlay: Locator) {
  await overlay.evaluate(async (element) => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const animations = element
      .getAnimations({ subtree: true })
      .filter(
        (animation) =>
          animation instanceof CSSAnimation &&
          Number.isFinite(animation.effect?.getComputedTiming().endTime),
      );
    await Promise.allSettled(animations.map((animation) => animation.finished));
  });
}
