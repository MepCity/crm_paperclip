import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleCreatePath, moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test.use({ hasTouch: true, reducedMotion: "reduce" });

async function expectPageToFit(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() =>
        Math.max(
          ...[
            document.documentElement,
            document.body,
            ...document.querySelectorAll("main, [data-record-frame], [data-record-scroller]"),
          ].map((element) => element.scrollWidth - element.clientWidth),
        ),
      ),
    )
    .toBe(0);
}

test("a touch reader can use a record and its edit and create forms at 390 px", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`${moduleListDefaultPath(org.slug, "Deals")}?presentation=table`);
  const record = page.locator('tbody a[href*="/tab/Deals/"]:not([href$="/edit"])').first();
  const href = await record.getAttribute("href");
  if (!href) throw new Error("Missing seeded deal");

  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto(href);
  const frame = page.locator("[data-record-frame]");
  const rail = frame.locator("[data-record-rail]");
  await expect(frame.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(rail).toBeHidden();
  await expectPageToFit(page);

  const toggle = frame.locator("[data-record-mobile-rail-control]").getByRole("button");
  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const scroller = frame.locator("[data-record-scroller]");
  const width = await scroller.evaluate((element) => element.clientWidth);
  await rail.getByRole("link", { name: "Notes", exact: true }).tap();
  await expect(rail).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(frame.locator('[data-related-card="notes"] h3')).toBeInViewport();
  expect(await scroller.evaluate((element) => element.clientWidth)).toBe(width);

  await page.setViewportSize({ width: 1485, height: 812 });
  await expect(rail).toBeVisible();
  await page.setViewportSize({ width: 390, height: 812 });

  for (const screen of [
    { path: `${href}/edit`, amountLabel: "Amount" },
    { path: moduleCreatePath(org.slug, "Quotes"), amountLabel: "List Price 1" },
  ]) {
    await page.goto(screen.path);
    const form = page.locator("[data-record-form-shell]");
    const amount = form.getByRole("textbox", { name: screen.amountLabel, exact: true });
    await expect(amount).toBeVisible();
    await expectPageToFit(page);
    const grid = form.locator("[data-record-form-grid]").first();
    await expect(grid).toHaveCSS("flex-direction", "column");
    const rows = grid.locator(
      ":scope > [data-record-form-column] > [data-form-field] > [data-record-form-row]",
    );
    const stacked = await rows.evaluateAll((elements) => {
      const boxes = elements.map((element) => element.getBoundingClientRect());
      return boxes.every((box, index) => box.top >= (boxes[index - 1]?.bottom ?? box.top));
    });
    expect(stacked).toBe(true);

    const fields = form.locator('input:not([type="checkbox"], [type="radio"]), textarea');
    const narrowFields = await fields.evaluateAll((elements) =>
      elements.flatMap((element) => {
        const { width, height } = element.getBoundingClientRect();
        if (
          !height ||
          getComputedStyle(element).visibility !== "visible" ||
          element.closest(".line-items--editor, .sr-only") ||
          width >= 200
        )
          return [];
        return [{ field: element.id || element.getAttribute("aria-label"), width }];
      }),
    );
    expect(narrowFields).toEqual([]);

    await amount.tap();
    await amount.fill("1234567");
    await expect(amount).toHaveValue("1234567");
    await expect(amount).toBeInViewport({ ratio: 1 });
    expect(
      await amount.evaluate((input: HTMLInputElement) => input.scrollWidth - input.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expectPageToFit(page);

    if (screen.path.endsWith("/edit")) {
      await form.getByRole("button", { name: "Cancel", exact: true }).tap();
      await page.getByRole("button", { name: "Yes, Leave Page" }).tap();
      await expect(form).toBeHidden();
    }
  }
});
