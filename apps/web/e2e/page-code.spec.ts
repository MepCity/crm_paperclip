import type { Locator, Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { untilSettled, untilTakenOver } from "./support/hydration";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

const CODE = /\/_next\/static\/chunks\/[^/]+\.js/;

test("a click from a list or a record waits for no code", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const asked: string[] = [];
  page.on("request", (request) => {
    if (CODE.test(request.url())) asked.push(request.url());
  });
  const settled = async (part: Locator) => {
    await untilSettled(page, part);
    asked.length = 0;
  };
  const list = `/crm/${slug}/tab/Contacts/list`;
  const row = page.locator("tbody a[href*='/tab/Contacts/']").first();
  const cards = page.locator("[id^='related-list']").first();
  const form = page.locator("main form").first();

  await page.goto(list);
  await expect(row).toBeVisible();
  await settled(row);
  await row.click();
  await expect(cards).toBeVisible();
  expect(asked, "from the list to a record").toEqual([]);

  // Opened on its own, a record knows less of its module than one that a list led to.
  await page.reload();
  await expect(cards).toBeVisible();
  const edit = page.getByRole("link", { name: "Edit", exact: true }).first();
  await settled(edit);
  await edit.click();
  await expect(form).toBeVisible();
  expect(asked, "from a record to its form").toEqual([]);

  await page.goto(list);
  await expect(row).toBeVisible();
  await settled(row);
  await page.getByRole("link", { name: "Create Contact", exact: true }).click();
  await expect(form).toBeVisible();
  expect(asked, "from the list to a new record").toEqual([]);
});

test("a page whose code did not come offers to try again", async ({ page, pageErrors }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  // Who saves data gets the code of a page when it opens, so here it is still missing.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "connection", { value: { saveData: true } }),
  );
  await page.goto(`/crm/${slug}/tab/Contacts/list`);
  const row = page.locator("tbody a[href*='/tab/Contacts/']").first();
  await expect(row).toBeVisible();
  // Before that a link is followed by the browser itself, with a new document.
  await untilTakenOver(row);
  await page.route(CODE, (route) => route.abort());
  await row.click();
  const message = page.getByRole("alertdialog", { name: "This page could not be opened." });
  await expect(message).toBeVisible();
  await page.unroute(CODE);
  await message.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("[id^='related-list']").first()).toBeVisible();
  // The files that were kept from coming, as the browser tells of them.
  const kept = pageErrors.filter((error) => !error.includes("net::ERR_FAILED"));
  pageErrors.splice(0, pageErrors.length, ...kept);
});

/** Opens a page whose code is held back until `press` is done. */
async function early(
  page: Page,
  path: string,
  press: () => Promise<void>,
  seen: () => Promise<void>,
) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(CODE, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(path, { waitUntil: "commit" });
  await press();
  release();
  await seen();
  await page.unroute(CODE);
}

test("what a person does before the code of the page has come is kept until it has", async ({
  page,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const list = `/crm/${slug}/tab/Contacts/list`;
  await page.goto(list);
  const row = page.locator("tbody a[href*='/tab/Contacts/']").first();
  const record = await row.getAttribute("href");
  if (!record) throw new Error("Expected the address of a record");

  await early(
    page,
    list,
    () => page.getByRole("button", { name: "Actions", exact: true }).click(),
    () => expect(page.getByRole("menuitem", { name: "Manage Tags", exact: true })).toBeVisible(),
  );
  const timeline = page.locator("[data-record-frame]").getByRole("tab", { name: "Timeline" });
  await early(
    page,
    record,
    () => timeline.click(),
    () => expect(timeline).toHaveAttribute("aria-selected", "true"),
  );
});

test("what a person types before the code of the page has come is kept", async ({ page }) => {
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  await early(
    page,
    "/sign-up",
    async () => {
      await field("Name").fill("Early Bird");
      await field("Email").fill(`early-${crypto.randomUUID()}@example.test`);
      await field("Password").fill("long-password-1");
    },
    async () => {
      await untilTakenOver(field("Name"));
      await field("Password").press("Enter");
      await expect(page).toHaveURL("/orgs/new", { timeout: 60_000 });
    },
  );
});
