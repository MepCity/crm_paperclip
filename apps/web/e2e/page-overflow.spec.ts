import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

// The shell owns the viewport: only regions inside it scroll. A visually hidden input that is
// positioned against <body> stretches the document, and the wheel (or focusing the input) then
// pushes the whole application off screen.
const MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Meetings",
  "Calls",
  "Campaigns",
  "Products",
  "Quotes",
  "Invoices",
  "Cases",
  "Solutions",
];

async function documentRange(page: Page) {
  return page.evaluate(() => ({
    height: document.documentElement.scrollHeight - window.innerHeight,
    main: (() => {
      const main = document.querySelector("#main-content");
      return main ? main.scrollHeight - main.clientHeight : 0;
    })(),
  }));
}

test("module lists never scroll the document", async ({ page }) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  for (const module of MODULES) {
    await page.goto(`/crm/${org.slug}/tab/${module}/list`);
    await expect(page.locator('main input[type="checkbox"]').first()).toBeAttached();
    expect(await documentRange(page), module).toEqual({ height: 0, main: 0 });
  }
});

test("a switch far down a profile page toggles without moving the shell", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/profiles`);
  await page.getByRole("link", { name: "Standard" }).first().click();
  const last = page.locator('main input[role="switch"]').last();
  await expect(last).toBeAttached();
  await last.evaluate((input) => (input as HTMLElement).focus());
  expect((await documentRange(page)).height).toBe(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator("header").first()).toBeInViewport();
});
