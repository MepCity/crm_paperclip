import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

const card = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const cardLink = (page: Page, name: string) =>
  card(page, name).getByRole("link", { name: new RegExp(`^${name}: `) });

test("the ready-made dashboard counts records and refreshes", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Analytics", exact: true })
    .click();
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Dashboards`);
  await expect(page.getByRole("heading", { name: "Analytics", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Dashboard list" })).toHaveValue("all");
  await expect(page.getByRole("combobox", { name: "Overview selector" })).toContainText(
    "Org Overview",
  );
  await expect(page.getByLabel("Scope: All Users")).toContainText("All Users");
  await expect(page.getByRole("button", { name: "Favorite Org Overview" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Create Dashboard" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "More actions" })).toBeEnabled();
  // The ready-made dashboard is changed in a copy.
  await expect(page.getByRole("button", { name: "Add Component" })).toHaveCount(0);

  for (const title of [
    "LEADS THIS MONTH",
    "REVENUE THIS MONTH",
    "DEALS IN PIPELINE",
    "ACCOUNTS THIS MONTH",
    "LAST 3 MONTHS PERFORMANCE MONITOR",
    "LEADS BY SOURCE",
    "PROLIFIC SALES REPS",
  ])
    await expect(card(page, title)).toBeVisible();
  // No goal is stored, so none is invented.
  for (const title of ["LEAD GENERATION TARGET - THIS YEAR", "REVENUE TARGET - THIS YEAR"])
    await expect(card(page, title)).toContainText("No target set");
  await expect(page.getByRole("button", { name: "Refresh Component" })).toHaveCount(9);

  const leads = cardLink(page, "LEADS THIS MONTH");
  await expect(card(page, "LEADS THIS MONTH")).not.toContainText("Loading");
  const before = (await leads.count()) ? Number((await leads.innerText()).replace(/\D/g, "")) : 0;
  const created = await page.request.post("/crm/v2.2/Leads", {
    headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
    data: { data: [{ Last_Name: "Analytics refresh example", Company: "Analytics example" }] },
  });
  expect(created.ok()).toBe(true);
  await page.getByRole("button", { name: "Refresh all components" }).click();
  await expect(leads).toHaveText(String(before + 1));
  await page.screenshot({ path: testInfo.outputPath("analytics-entry.png"), fullPage: true });

  // The number opens its records.
  await leads.click();
  const records = page.getByRole("region", { name: "Records", exact: true });
  await expect(records.getByRole("link", { name: "Analytics refresh example" })).toBeVisible();
  await expect(records.locator("tbody tr")).toHaveCount(before + 1);
});

test("a dashboard built by clicking is still there after a reload", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 2048, height: 1163 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  for (const Lead_Source of ["Partner", "Partner", "Trade Show"]) {
    const created = await page.request.post("/crm/v2.2/Leads", {
      headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
      data: { data: [{ Last_Name: "Chart", Company: "Dashboard example", Lead_Source }] },
    });
    expect(created.ok()).toBe(true);
  }
  await page.goto(`/crm/${org.slug}/tab/Dashboards`);
  await page.getByRole("button", { name: "Create Dashboard" }).click();
  const name = page.getByRole("textbox", { name: "Dashboard name" });
  await expect(name).toHaveValue("Untitled Dashboard");
  await expect(page.getByRole("button", { name: "Edit dashboard access" })).toBeVisible();
  await name.fill("Team overview");
  await page.screenshot({ path: testInfo.outputPath("dashboard-create.png") });

  await page.getByRole("button", { name: "Chart", exact: true }).click();
  await page.getByRole("button", { name: "Quick chart" }).click();
  const chart = page.getByRole("dialog", { name: "Add Chart" });
  await expect(chart.getByText("Select a module to display a visual preview.")).toBeVisible();
  await expect(chart.getByRole("button", { name: "Done" })).toBeDisabled();
  await chart.getByRole("textbox", { name: "Component Name" }).fill("Sources");
  await chart.getByRole("combobox", { name: "Module", exact: true }).selectOption("Leads");
  await chart.getByRole("combobox", { name: "Grouping" }).selectOption("Lead_Source");
  // Only the records of this test.
  await chart.getByRole("button", { name: "+ Add condition" }).click();
  const criteria = chart.getByRole("region", { name: "Criteria filter" });
  await criteria.getByRole("combobox", { name: "Field 1" }).selectOption("Company");
  await criteria.getByRole("textbox").fill("Dashboard example");
  await expect(chart.getByRole("img", { name: "Partner: 2" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("chart-criteria.png") });
  await chart.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/tab\/Dashboards\/[0-9a-f-]{36}$/);

  await page.reload();
  await expect(page.getByRole("combobox", { name: "Overview selector" })).toContainText(
    "Team overview",
  );
  const sources = card(page, "Sources");
  await expect(sources.getByRole("link", { name: "Trade Show: 1" })).toBeVisible();
  await sources.getByRole("link", { name: "Partner: 2" }).click();
  await expect(
    page.getByRole("region", { name: "Records", exact: true }).locator("tbody tr"),
  ).toHaveCount(2);
});
