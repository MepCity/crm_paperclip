import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

async function createRecord(
  page: Page,
  orgSlug: string,
  module: string,
  data: Record<string, unknown>,
): Promise<string> {
  const response = await page.request.post(`/crm/v2.2/${module}`, {
    headers: { "X-CRM-ORG": orgSlug, Origin: new URL(page.url()).origin },
    data: { data: [data] },
  });
  const body = await response.json();
  expect(response.status(), `${module} ${JSON.stringify(body)}`).toBeLessThan(300);
  return body.data[0].details.id as string;
}

test("Report detail: metrics without data are named, every control works, back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  // The address of a report that was replaced leads to the one that took its place.
  await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-2`);
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Reports/sample-report-64`);
  const report = page.getByRole("region", { name: "Report detail" });
  await expect(report.getByRole("heading", { name: "Email Analytics" })).toBeVisible();
  await expect(report.locator("[aria-disabled=true]")).toHaveCount(0);
  await expect(
    report.getByText(/This application does not record: Date, Template Name/),
  ).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveCount(8);
  await page.getByRole("button", { name: "Refresh report" }).click();
  await expect(page.getByText("No Data Found")).toBeVisible();
  await page.getByRole("link", { name: "Back to Reports" }).click();
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Reports`);
});

test("Report detail over a module with seeded records displays formatted values", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);

  const account = await createRecord(page, org.slug, "Accounts", { Account_Name: "Alpha" });
  await createRecord(page, org.slug, "Deals", {
    Deal_Name: "Synthetic lost deal",
    Account_Name: { id: account },
    Stage: "Closed Lost",
    Reason_For_Loss__s: "Competition",
    Closing_Date: "2030-06-15",
    Amount: 12500.5,
  });
  await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-78`);
  const row = page.getByRole("row").filter({ hasText: "Synthetic lost deal" });
  await expect(row).toBeVisible();
  await expect(row.getByRole("cell").nth(1)).toHaveText("Alpha");
  // The company settings decide pattern and separators, as on record pages.
  await expect(row.getByRole("cell").nth(2)).toHaveText("15.06.2030");
  await expect(row.getByRole("cell").nth(3)).toContainText("12");

  // Calls, meetings and tasks are counted together; what only mail knows stays empty.
  await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-61`);
  await expect(page.getByText("does not record: Sent, Replied")).toBeVisible();
  await expect(page.getByText(/^Grand Total \([1-9]\d*\)$/)).toBeVisible();
});

test("Report detail respects tenant scope: records from another organization do not appear", async ({
  page,
}) => {
  // Note: No restricted-user fixture exists in e2e support (tested in unit tests via canReadRecord);
  // tenant isolation is verified here at the e2e boundary.
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org1 = await createOrganization(page);
  const account = await createRecord(page, org1.slug, "Accounts", { Account_Name: "Org1" });
  await createRecord(page, org1.slug, "Deals", {
    Deal_Name: "Confidential Org1 deal",
    Account_Name: { id: account },
    Stage: "Qualification",
    Closing_Date: "2030-06-15",
  });

  const org2 = await createOrganization(page);

  await page.goto(`/crm/${org2.slug}/tab/Reports/sample-report-76`);
  await expect(page.getByText("Confidential Org1 deal")).not.toBeVisible();

  await page.goto(`/crm/${org1.slug}/tab/Reports/sample-report-76`);
  await expect(page.getByText("Confidential Org1 deal")).toBeVisible();
});

test("the reports over orders, vendors, accounts and contacts open, and a copy keeps the ranking", async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  // Last by name, first by the number of its deals.
  const busiest = await createRecord(page, org.slug, "Accounts", { Account_Name: "Zeta" });
  for (let deal = 1; deal <= 20; deal++)
    await createRecord(page, org.slug, "Deals", {
      Deal_Name: `Zeta ${deal}`,
      Account_Name: { id: busiest },
      Stage: "Qualification",
      Closing_Date: "2030-06-15",
    });
  const report = page.getByRole("region", { name: "Report detail" });
  const groups = report.locator("th[scope=rowgroup]");
  for (const [number, name, grouped] of [
    [49, "Sales Orders by Owner", true],
    [50, "Sales Orders by Status", true],
    [51, "Sales Orders by Accounts", true],
    [52, "Purchase Orders by Status", true],
    [53, "Contacts vs Purchases", true],
    [54, "Vendors vs Purchases", true],
    [55, "Amount by Vendors", true],
    [56, "Accounts by Industry", true],
    [58, "Contact Mailing List", false],
    [57, "Key Accounts", true],
  ] as const) {
    await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-${number}`);
    await expect(report.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(report.getByText(/^Grand Total \([1-9]\d*\)$/)).toBeVisible();
    if (grouped) await expect(groups.first()).toBeVisible();
    else await expect(groups).toHaveCount(0);
  }
  const counts = (await groups.allInnerTexts()).map((text) => Number(/\((\d+)\)$/.exec(text)?.[1]));
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
  const most = "Zeta (20)";
  await expect(groups.first()).toHaveText(most);

  await page.goto(`/crm/${org.slug}/tab/Reports`);
  const actions = page.getByRole("button", { name: "Report actions: Key Accounts", exact: true });
  await actions.locator("xpath=ancestor::tr").hover();
  await actions.click();
  await page.getByRole("menuitem", { name: "Clone", exact: true }).click();
  await page.getByRole("link", { name: "Key Accounts (copy)", exact: true }).click();
  await expect(groups.first()).toHaveText(most);
  await page.goto(`${page.url()}/edit`);
  const order = page.getByRole("combobox", { name: "Row group 1 order" });
  await expect(order).toHaveValue("summary desc");
  await order.selectOption("Ascending");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(report.getByRole("heading", { name: "Key Accounts (copy)" })).toBeVisible();
  await expect(groups.first()).not.toHaveText(most);
});
