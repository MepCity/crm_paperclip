import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

async function openReports(page: Page) {
  await page.setViewportSize({ width: 1470, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Reports", exact: true })
    .click();
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Reports`);
  await expect(page.getByRole("table")).toBeVisible();
  return org;
}

test("report list: columns, search, categories, folders and favourites", async ({ page }) => {
  const org = await openReports(page);
  const table = page.getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(67);
  for (const name of ["Report Name", "Description", "Folder", "Last Accessed Date", "Created By"])
    await expect(table.getByRole("columnheader", { name })).toBeVisible();
  // Ready-made reports have no creator, and nobody opened one yet.
  await expect(table.getByRole("row").nth(3).getByRole("cell").nth(4)).toHaveText("-");

  await page.getByRole("textbox", { name: "Search All Reports" }).fill("locality");
  await expect(table.getByRole("row")).toHaveCount(3);
  await page.getByRole("textbox", { name: "Search All Reports" }).fill("");

  await page.getByRole("button", { name: "All Reports", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("option")).toHaveText([
    "All Reports",
    "My Reports",
    "Favorites",
    "Recently Viewed",
    "Shared Reports",
    "Scheduled Reports",
    "Recently Deleted",
    "Account and Contact Reports",
    "Deal Reports",
    "Lead Reports",
    "Campaign Reports",
    "Case and Solution Reports",
    "Product Reports",
    "Vendor Reports",
    "Quote Reports",
    "Sales Order Reports",
    "Purchase Order Reports",
    "Invoice Reports",
    "Sales Metrics Reports",
    "Email Reports",
    "Meeting Reports",
    "Project Reports",
  ]);
  await dialog.getByRole("textbox", { name: "Search Folder" }).fill("meeting");
  await dialog.getByRole("option", { name: "Meeting Reports", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(table.getByRole("row")).toHaveCount(7);

  await page
    .getByRole("button", {
      name: "Add Number of Check-Ins by Salesperson to favorites",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove Number of Check-Ins by Salesperson from favorites" }),
  ).toBeVisible();
  await table
    .getByRole("link", { name: "Number of Check-Ins by Salesperson", exact: true })
    .click();
  await expect(page).toHaveURL(`/crm/${org.slug}/tab/Reports/sample-report-67`);
  await expect(page.getByRole("region", { name: "Report detail" })).toBeVisible();
  await page.goto(`/crm/${org.slug}/tab/Reports`);
  for (const [from, to] of [
    ["All Reports", "Favorites"],
    ["Favorites", "Recently Viewed"],
  ] as const) {
    await page.getByRole("button", { name: from, exact: true }).click();
    await page.getByRole("option", { name: to, exact: true }).click();
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table.getByRole("row").nth(1)).toContainText("Number of Check-Ins by Salesperson");
  }
});

test("a grouped report is created, saved, exported, cloned, deleted and restored", async ({
  page,
}) => {
  const org = await openReports(page);
  await page.getByRole("button", { name: "Create Report", exact: true }).click();
  const form = page.getByRole("dialog", { name: /^Create.* Report$/ });
  await expect(form.getByRole("button", { name: "Continue" })).toBeDisabled();
  await form.getByRole("button", { name: /Select Primary Module/ }).click();
  await expect(page.getByRole("option")).toHaveCount(24);
  await page.getByRole("option", { name: "Deals", exact: true }).click();
  await form.getByRole("button", { name: "Continue" }).click();

  await page.getByRole("textbox", { name: "Report Name" }).fill("Pipeline");
  for (const name of ["Deal Name", "Amount"])
    await page
      .locator("label")
      .filter({ has: page.getByRole("checkbox", { name, exact: true }) })
      .click();
  const select = (name: string, value: string) =>
    page.getByRole("combobox", { name, exact: true }).selectOption(value);
  await page.getByRole("button", { name: "+ Add group level" }).click();
  await select("Group level 1", "Stage");
  await page.getByRole("button", { name: "+ Add group level" }).click();
  await select("Group level 2", "Closing_Date");
  await select("Group level 2 period", "month");
  await page.getByRole("button", { name: "+ Add summary" }).click();
  await select("Summary 1 field", "Amount");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const report = page.getByRole("region", { name: "Report detail" });
  await expect(report.getByRole("heading", { name: "Pipeline" })).toBeVisible();
  await page.reload();
  await expect(report.getByText("Grand Total (250)")).toBeVisible();
  // The counts of the first level add up to all records.
  await report.getByRole("button", { name: "Hide Details" }).click();
  // The first cell of a line that also begins a month is the stage.
  const headers = await report
    .locator("tr:has(th[scope=rowgroup] + th[scope=rowgroup]) > th:first-child")
    .allInnerTexts();
  const counts = headers.map((text) => Number(/\((\d+)\)/.exec(text)?.[1]));
  expect(counts.length).toBeGreaterThan(1);
  expect(counts.reduce((sum, count) => sum + count, 0)).toBe(250);

  await report.getByRole("button", { name: "More" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Excel, as shown" }).click();
  expect((await download).suggestedFilename()).toBe("Pipeline.xlsx");

  await page.goto(`/crm/${org.slug}/tab/Reports`);
  const table = page.getByRole("table");
  const action = async (name: string) => {
    const button = page.getByRole("button", { name: "Report actions: Pipeline", exact: true });
    await button.locator("xpath=ancestor::tr").hover();
    await button.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  const link = table.getByRole("link", { name: "Pipeline", exact: true });
  await action("Clone");
  await expect(table.getByRole("link", { name: "Pipeline (copy)", exact: true })).toBeVisible();
  await action("Delete");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(link).toHaveCount(0);
  await page.getByRole("button", { name: "All Reports", exact: true }).click();
  await page.getByRole("option", { name: "Recently Deleted", exact: true }).click();
  await action("Restore");
  // It leaves the deleted list once the server has answered; an earlier reload reads the old list.
  // Not by role: an open menu hides the rest of the page from the accessibility tree.
  await expect(page.locator("table").getByText("Pipeline", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(link).toBeVisible();
});
