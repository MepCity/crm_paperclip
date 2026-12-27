import { expect, type Page } from "@playwright/test";

/** Match the rail width used when the module's geometry was measured. */
export async function resizeNavigationRailToMaximum(page: Page) {
  const handle = page.getByRole("separator", { name: "Resize navigation menu" });
  const box = await handle.boundingBox();
  if (!box) throw new Error("Expected the navigation resize handle.");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y);
  await page.mouse.up();
  await expect(handle).toHaveAttribute("aria-valuenow", "320");
}
