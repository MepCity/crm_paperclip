import type { Page } from "@playwright/test";
import { expect } from "./test";

/** Open a list once the browser has stored the hint that lets the page carry its data. */
export async function openHydratedList(page: Page, path: string) {
  const url = new URL(path, page.url());
  await expect
    .poll(async () =>
      (await page.context().cookies(url.href)).some(({ name }) => name === "crm_list_canvas"),
    )
    .toBe(true);
  await page.goto(url.href);
}
