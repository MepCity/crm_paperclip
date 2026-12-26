import type { Page } from "@playwright/test";
import { expect } from "./test";

/** Closes the open menu with the key and sees it go. */
export async function closeMenu(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}
