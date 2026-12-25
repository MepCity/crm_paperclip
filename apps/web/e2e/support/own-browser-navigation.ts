import type { Page } from "@playwright/test";
import { expect } from "./test";

/** Start a document navigation from the CRM so it carries same-origin fetch metadata. */
export async function openHydratedList(page: Page, path: string) {
  const url = new URL(path, page.url());
  await expect
    .poll(async () =>
      (await page.context().cookies(url.href)).some(({ name }) => name === "crm_list_canvas"),
    )
    .toBe(true);
  await Promise.all([
    page.waitForURL(url.href, { waitUntil: "load" }),
    page.evaluate((href) => window.location.assign(href), url.href),
  ]);
}
