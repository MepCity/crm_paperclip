import type { Page } from "@playwright/test";
import { expect } from "./test";

/** The key works from the moment the menu holds the focus. */
export async function closeMenu(page: Page) {
  await expect(page.locator("[role=menu]:focus, [role=menu] :focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}
