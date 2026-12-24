import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test.beforeEach(({ page }) => page.setViewportSize({ width: 1470, height: 900 }));

const post = async (page: Page, slug: string, module: string, row: object) => {
  const response = await page.request.post(`/crm/v2.2/${module}`, {
    headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
    data: { data: [row] },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).data[0].details.id as string;
};

test("leads are filtered by e-mails and cadences, and a view keeps a condition on notes", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(moduleListDefaultPath(org.slug, "Leads"));
  const id = await post(page, org.slug, "Leads", { Last_Name: "With a note", Company: "Example" });
  await post(page, org.slug, "Notes", {
    Parent_Id: { module: "Leads", id },
    Note_Title: "Renewal",
    Note_Content: "Call in spring",
  });
  await page.reload();
  const panel = page.locator(".module-list-page");
  const rows = page.getByRole("table", { name: "Records" }).locator("tbody tr");
  await expect(rows.first()).toBeVisible();

  // Nobody has sent a mail here, so no lead has a latest one, and none is without that.
  await panel.getByRole("checkbox", { name: "Latest Email Status" }).click({ force: true });
  await panel.getByRole("button", { name: "Apply Filter" }).click();
  await expect(rows).toHaveCount(0);
  await panel.getByRole("button", { name: "Clear" }).click();
  await expect(rows.first()).toBeVisible();
  await panel.getByRole("checkbox", { name: "Cadences" }).click({ force: true });
  await panel.getByRole("button", { name: "Apply Filter" }).click();
  await expect(rows).toHaveCount(0);

  await page.goto(moduleListDefaultPath(org.slug, "Leads"));
  await page.getByRole("button", { name: "Custom views" }).click();
  await page.getByRole("menuitem", { name: "New Custom View" }).click();
  const dialog = page.getByRole("region", { name: "New Custom View" });
  await dialog.getByLabel("Enter Custom View Name").fill("Renewals");
  await dialog.getByRole("switch", { name: "Related Modules Criteria" }).click({ force: true });
  await dialog.getByRole("button", { name: "+ Add related module" }).click();
  await dialog.getByLabel("Related module 1").selectOption("Notes");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  // The sample data has one lead with notes of its own.
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "With a note" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "Sample 001 Lead 001" })).toHaveCount(1);
  await page.reload();
  await expect(rows).toHaveCount(2);
});

test("a dashboard is narrowed as a whole, put in order and shown alone", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/tab/Dashboards`);
  await post(page, org.slug, "Leads", {
    Last_Name: "Partner lead",
    Company: "Example",
    Lead_Source: "Partner",
  });
  const choose = async (item: string) => {
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  await choose("Clone");
  await expect(page).toHaveURL(/tab\/Dashboards\/[0-9a-f-]{36}$/);

  await choose("Add Dashboard Filters");
  const dialog = page.getByRole("dialog", { name: "Dashboard Filters" });
  await dialog.getByLabel("Module").selectOption("Leads");
  await dialog.getByRole("button", { name: "Fields" }).click();
  await page.getByRole("option", { name: "Lead Source", exact: true }).click();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();

  const bar = page.getByRole("region", { name: "Dashboard Filters" });
  await bar.getByLabel("Field 1").selectOption("Lead_Source");
  await bar.getByLabel("Value 1").selectOption({ label: "Partner" });
  await bar.getByRole("button", { name: "Save for me" }).click();
  const sources = page.getByRole("region", { name: "LEADS BY SOURCE", exact: true });
  const mark = (name: string) =>
    page.getByRole("img", {
      name: `${name}: the dashboard filter does not apply to this component`,
    });
  await expect(mark("DEALS IN PIPELINE")).toBeVisible();
  await expect(mark("LEADS BY SOURCE")).toHaveCount(0);
  await expect(sources.getByRole("link")).toHaveCount(1);
  await expect(page.getByText(/^Saved for you/)).toBeVisible();
  await page.reload();
  await expect(sources.getByRole("link")).toHaveCount(1);

  await choose("Edit Dashboard Filters");
  await expect(dialog.getByRole("button", { name: "Fields" })).toContainText("Lead Source");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await choose("Reorder");
  const order = page.getByRole("dialog", { name: "Reorder" });
  await order.getByRole("button", { name: "Move LEADS THIS MONTH down" }).click();
  await order.getByRole("button", { name: "Save order" }).click();
  const titles = page.getByRole("region", { name: "Analytics" }).locator("section h2");
  await expect(titles.first()).toHaveText("REVENUE THIS MONTH");
  await choose("View Full Screen");
  await expect(page.locator("[data-page-chrome]").first()).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Leave full screen" })).toHaveCount(0);
  // The order shows before it is stored, so the first reload may come too early.
  await expect(async () => {
    await page.reload();
    await expect(titles.first()).toHaveText("REVENUE THIS MONTH", { timeout: 5000 });
  }).toPass({ timeout: 30_000 });
});
