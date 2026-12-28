import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleCreatePath, moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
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
            ...document.querySelectorAll(
              "main, [data-record-frame], [data-record-scroller], [data-advanced-search]",
            ),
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

test("a phone list keeps its controls in view and closes the drawer after navigation", async ({
  page,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto(`${moduleListDefaultPath(slug, "Leads")}?presentation=table`);
  const list = page.locator(".module-list-page");
  const name = list.locator("tbody [data-list-open-column] a").first();
  const filter = list.getByRole("button", { name: "Filter", exact: true });
  const panel = list.getByRole("region", { name: "Filter Leads by" });
  const scroller = list.locator("[data-record-table] > section");

  await expect(name).toBeInViewport({ ratio: 1 });
  await expect(list.getByRole("link", { name: "Create Lead", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(list.getByRole("button", { name: "Actions", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(list.getByRole("group", { name: "Records summary" })).toBeInViewport({ ratio: 1 });
  await expectPageToFit(page);
  expect(await scroller.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0);
  await expect(panel).toBeHidden();
  const start = await scroller.evaluate((node) => ({
    left: node.getBoundingClientRect().left,
    width: node.clientWidth,
  }));
  await filter.tap();
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toBeVisible();
  expect(
    await scroller.evaluate((node) => ({
      left: node.getBoundingClientRect().left,
      width: node.clientWidth,
    })),
  ).toEqual(start);
  await expect(panel).toHaveCSS("position", "absolute");
  await filter.tap();
  await expect(panel).toBeHidden();

  const views = list.getByRole("button", { name: "Custom views", exact: true });
  await views.tap();
  await expect(page.getByRole("menu", { name: "Custom views" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1280, height: 812 });
  await expect(panel).toBeVisible();
  await page.setViewportSize({ width: 390, height: 812 });
  await expect(panel).toBeHidden();

  const drawer = page.getByRole("complementary", { name: "Navigation rail" });
  await page.getByRole("button", { name: "Show Menu" }).tap();
  await drawer.getByRole("link", { name: "Contacts", exact: true }).tap();
  await expect(page).toHaveURL(/\/tab\/Contacts(?:\/|$)/);
  await expect(drawer).toBeHidden();
  await expect(page.locator("#main-content")).toBeFocused();

  await page.goto(`${moduleListDefaultPath(slug, "Leads")}?presentation=sheet`);
  await expect(page.locator(".sheet-grid tbody [data-list-open-column]").first()).toBeInViewport({
    ratio: 1,
  });
  await expectPageToFit(page);

  await page.goto(`${moduleListDefaultPath(slug, "Deals")}?presentation=board`);
  const board = page.locator("[data-board-scroll]");
  await expect(board).toBeVisible();
  await expect(page.getByRole("button", { name: "Board settings" })).toBeInViewport({ ratio: 1 });
  expect(await board.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0);
  await expectPageToFit(page);
});

test("phone documents and work queue leave room for row content", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.setViewportSize({ width: 390, height: 812 });
  await page.goto(`/crm/${slug}/tab/Documents`);

  const tree = page.getByRole("complementary", { name: "Folders", exact: true });
  const folders = page.getByRole("button", { name: "Folders", exact: true });
  await expect(tree).toBeHidden();
  await folders.tap();
  await tree.getByRole("button", { name: "Add team folder" }).tap();
  await page.getByRole("textbox", { name: "Name" }).fill("Planning");
  await page.getByRole("button", { name: "Create", exact: true }).tap();
  await expect(tree).toBeHidden();

  const name = "Quarterly planning files";
  await page.getByRole("button", { name: "New folder", exact: true }).tap();
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).tap();
  const folder = page
    .getByRole("list", { name: "Documents" })
    .getByRole("button", { name, exact: true });
  await expect(folder).toBeInViewport({ ratio: 1 });
  const metrics = await folder.evaluate((node) => ({
    width: node.clientWidth,
    lines: node.scrollHeight / Number.parseFloat(getComputedStyle(node).lineHeight),
  }));
  expect(metrics.width).toBeGreaterThan(80);
  expect(metrics.lines).toBeLessThanOrEqual(2);
  const row = folder.locator("xpath=ancestor::li");
  await expect(row.locator("[data-document-modified]")).toBeInViewport({ ratio: 1 });
  await expect(row.getByRole("button", { name: `More actions for ${name}` })).toBeInViewport({
    ratio: 1,
  });
  const details = page.getByRole("region", { name: "Details", exact: true });
  await expect(details).toBeHidden();
  await page.getByRole("button", { name: "Details", exact: true }).tap();
  await expect(details).toBeVisible();
  await details.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(details).toBeHidden();
  await expectPageToFit(page);

  await page.goto(`/crm/${slug}/workqueue`);
  await page.getByRole("button", { name: "Get Started", exact: true }).tap();
  const table = page.locator(".workqueue-table-scroll");
  const headers = table.getByRole("columnheader");
  await expect(headers.nth(4)).toBeVisible();
  expect(
    await headers.evaluateAll((cells) =>
      cells.slice(0, -1).every((cell) => cell.getBoundingClientRect().width >= 80),
    ),
  ).toBe(true);
  expect(await table.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0);
  await expectPageToFit(page);
});

test("representative pages fit at 390 px", async ({ page }) => {
  test.setTimeout(90_000);
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await createRecord(page, slug, "Leads", {
    Last_Name: "Mobile layout check",
    Company: "Example",
  });
  await page.setViewportSize({ width: 390, height: 812 });

  const root = `/crm/${slug}`;
  const pages = [
    { path: root, ready: page.getByRole("heading", { name: "Home", exact: true }) },
    { path: `${root}/tab/Reports`, ready: page.getByRole("button", { name: "Create Report" }) },
    {
      path: `${root}/tab/Reports/sample-report-56`,
      ready: page.getByRole("region", { name: "Report Detail" }),
    },
    {
      path: `${root}/tab/Dashboards`,
      ready: page.getByRole("button", { name: "Create Dashboard" }),
    },
    {
      path: `${root}/calendar`,
      ready: page.locator(".calendar-toolbar").getByRole("button", { name: "Create", exact: true }),
    },
    { path: `${root}/settings`, ready: page.getByRole("link", { name: "Modules and Fields" }) },
    {
      path: `${root}/settings/modules`,
      ready: page.getByRole("columnheader", { name: "Module Name" }),
    },
    ...["Tasks", "Meetings", "Calls"].map((module) => ({
      path: `${moduleListDefaultPath(slug, module)}?presentation=table`,
      ready: page.locator('.module-list-page [data-list-toolbar="true"]'),
    })),
    {
      path: `${root}/tab/Projects`,
      ready: page.getByRole("heading", { name: "Projects", exact: true }),
    },
    {
      path: `${root}/tab/Forecasts`,
      ready: page.getByRole("heading", { name: "Forecast Your Sales" }),
    },
    {
      path: `${root}/search?q=Mobile+layout+check`,
      ready: page.getByRole("link", { name: "Mobile layout check", exact: true }),
    },
  ];

  for (const { path, ready } of pages) {
    await test.step(path.replace(root, "/crm"), async () => {
      await page.goto(path);
      await expect(ready).toBeVisible();
      await expectPageToFit(page);
    });
  }
});
