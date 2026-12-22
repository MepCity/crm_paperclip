import { expect, type Page } from "@playwright/test";

/**
 * Opens the component gallery and waits until it stops growing. The token lists fill in after
 * hydration and the address form loads its fields last; both push every later section down, so a
 * position read before that belongs to a different layout than the one read after it.
 */
export async function openGallery(page: Page): Promise<void> {
  await page.goto("/dev/ui");
  const lastToLoad = page.locator('section[aria-labelledby="demo-record-form-address"]');
  await expect(lastToLoad.getByRole("button", { name: "Save", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}
