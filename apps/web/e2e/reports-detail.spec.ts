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

/**
 * Mass-deletes all unlocked Events in an organization.
 * The fixture seed pre-populates 250 records where index 125 is locked.
 * Deleting the remaining 249 records leaves only index 125, which does not match
 * Lead meeting criteria, producing a verified 0-record empty state.
 */
async function deleteUnlockedEvents(page: Page, orgSlug: string): Promise<void> {
  const baseId = 130000000000000000n;
  const ids = Array.from({ length: 250 }, (_, i) => String(baseId + BigInt(i))).filter(
    (_, i) => i !== 125,
  );
  const response = await page.request.post("/crm/v2.2/Events/actions/mass_delete", {
    headers: { "X-CRM-ORG": orgSlug, Origin: new URL(page.url()).origin },
    data: { ids },
  });
  expect(response.status()).toBeLessThan(300);
}

test("Report detail: metrics without data are named, every control works, back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-2`);
  const report = page.getByRole("region", { name: "Report detail" });
  await expect(report.getByRole("heading", { name: "Message engagement summary" })).toBeVisible();
  await expect(report.locator("[aria-disabled=true]")).toHaveCount(0);
  await expect(
    report.getByText(/This application does not record: Bounced, Tracked/),
  ).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveCount(9);
  await page.getByRole("button", { name: "Refresh report" }).click();
  await expect(table.getByRole("row").nth(1)).toBeVisible();
  await page.getByRole("link", { name: "Back to Reports" }).click();
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Reports`);
});

test("Report detail over a module with no records displays empty-result state", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);

  await deleteUnlockedEvents(page, org.slug);

  await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-12`);
  await expect(
    page
      .getByRole("region", { name: "Report detail" })
      .getByRole("heading", { name: "Lead meeting summary" }),
  ).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader")).toHaveCount(6);
  await expect(table.getByRole("row")).toHaveCount(1);
  await expect(page.getByText("No Data Found")).toBeVisible();
});

test("Report detail over a module with seeded records displays formatted values", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);

  await createRecord(page, org.slug, "Events", {
    Event_Title: "Quarterly Strategy Review",
    Start_DateTime: "2030-06-15T09:00:00.000Z",
    End_DateTime: "2030-06-15T10:30:00.000Z",
    Meeting_Venue__s: "In-office",
    Venue: "Conference Room Alpha",
  });

  await createRecord(page, org.slug, "Campaigns", {
    Campaign_Name: "Synthetic Outreach Campaign",
    Type: "Email",
    Num_sent: "2500",
    Expected_Response: "350",
    Budgeted_Cost: 12500,
    Actual_Cost: 9800,
  });

  // Verify meeting report formatted dates and text
  await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-9`);
  const meetingRow = page.getByRole("row").filter({ hasText: "Quarterly Strategy Review" });
  await expect(meetingRow).toBeVisible();
  await expect(meetingRow.getByRole("cell").nth(0)).toHaveText("Quarterly Strategy Review");
  // The company settings decide pattern, separators and time zone, as on record pages: the
  // stored 09:00Z reads 12:00 PM in the organization's default Europe/Istanbul zone.
  await expect(meetingRow.getByRole("cell").nth(2)).toHaveText("15.06.2030 12:00 PM");
  await expect(meetingRow.getByRole("cell").nth(3)).toHaveText("15.06.2030 1:30 PM");
  await expect(meetingRow.getByRole("cell").nth(4)).toHaveText("Conference Room Alpha");

  // Verify outreach report formatted numbers
  await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-1`);
  const outreachRow = page.getByRole("row").filter({ hasText: "Synthetic Outreach Campaign" });
  await expect(outreachRow).toBeVisible();
  await expect(outreachRow.getByRole("cell").nth(0)).toHaveText("Synthetic Outreach Campaign");
  // Whole numbers carry no group sign, as on lists and record pages; money does.
  await expect(outreachRow.getByRole("cell").nth(1)).toHaveText("2500");
  // Costs and expected answers are not message statistics: untracked metrics stay empty.
  for (let index = 2; index < 9; index++)
    await expect(outreachRow.getByRole("cell").nth(index)).toHaveText("—");
});

test("Report detail respects tenant scope: records from another organization do not appear", async ({
  page,
}) => {
  // Note: No restricted-user fixture exists in e2e support (tested in unit tests via canReadRecord);
  // tenant isolation is verified here at the e2e boundary.
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org1 = await createOrganization(page);
  await createRecord(page, org1.slug, "Campaigns", {
    Campaign_Name: "Confidential Org1 Campaign",
    Type: "Email",
    Num_sent: "500",
  });

  const org2 = await createOrganization(page);

  await page.goto(`/crm/${org2.slug}/tab/Reports/sample-report-1`);
  await expect(page.getByText("Confidential Org1 Campaign")).not.toBeVisible();

  await page.goto(`/crm/${org1.slug}/tab/Reports/sample-report-1`);
  await expect(page.getByText("Confidential Org1 Campaign")).toBeVisible();
});

test("the reports over orders, vendors, accounts and contacts open, and a copy keeps the ranking", async ({
  page,
}) => {
  test.slow();
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const Account_Name = "Ranked first";
  const account = await createRecord(page, org.slug, "Accounts", { Account_Name });
  await createRecord(page, org.slug, "Deals", {
    Deal_Name: "The largest deal",
    Account_Name: { id: account },
    Stage: "Closed Won",
    Closing_Date: "2026-12-31",
    Amount: 90_000_000,
  });
  const report = page.getByRole("region", { name: "Report detail" });
  const groups = report.locator("th[scope=rowgroup]");
  for (const [number, name, grouped] of [
    [49, "Sales orders by owner", true],
    [50, "Sales orders by status", true],
    [51, "Sales orders by account", true],
    [52, "Purchase orders by status", true],
    [53, "Contacts and their purchases", true],
    [54, "Vendors and their purchases", true],
    [55, "Vendors by amount", true],
    [56, "Accounts by industry", true],
    [58, "Contact mailing list", false],
    [57, "Key accounts", true],
  ] as const) {
    await page.goto(`/crm/${org.slug}/tab/Reports/sample-report-${number}`);
    await expect(report.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(report.getByText(/^Grand Total \([1-9]\d*\)$/)).toBeVisible();
    if (grouped) await expect(groups.first()).toBeVisible();
    else await expect(groups).toHaveCount(0);
  }
  await expect(groups.first()).toHaveText(`${Account_Name} (1)`);

  await page.goto(`/crm/${org.slug}/tab/Reports`);
  const actions = page.getByRole("button", { name: "Report actions: Key accounts", exact: true });
  await actions.locator("xpath=ancestor::tr").hover();
  await actions.click();
  await page.getByRole("menuitem", { name: "Clone", exact: true }).click();
  await page.getByRole("link", { name: "Key accounts (copy)", exact: true }).click();
  await expect(groups.first()).toHaveText(`${Account_Name} (1)`);
  await page.goto(`${page.url()}/edit`);
  const order = page.getByRole("combobox", { name: "Group level 1 order" });
  await expect(order).toHaveValue("summary desc");
  await order.selectOption("Ascending");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(groups.first()).not.toHaveText(`${Account_Name} (1)`);
});
