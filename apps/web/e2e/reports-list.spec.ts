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
  await expect(table.getByRole("row")).toHaveCount(64);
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
  ]);
  await dialog.getByRole("textbox", { name: "Search Folder" }).fill("meeting");
  await dialog.getByRole("option", { name: "Meeting Reports", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Search Meeting Reports" })).toBeVisible();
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
  const report = `/crm/${org.slug}/tab/Reports/sample-report-67`;
  // The page stores the visit by itself; a page load right away would cut that off.
  const visited = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.ok() &&
      new URL(response.url()).pathname === report,
  );
  await table
    .getByRole("link", { name: "Number of Check-Ins by Salesperson", exact: true })
    .click();
  await expect(page).toHaveURL(report);
  await expect(page.getByRole("region", { name: "Report detail" })).toBeVisible();
  await visited;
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
  await page.setViewportSize({ width: 1485, height: 812 });
  const create = page.getByRole("button", { name: "Create Report", exact: true });
  const rail = page.locator("#navigation-rail");
  const form = page.getByRole("dialog", { name: /^Create.* Report$/ });
  await create.click();
  await expect(rail).toHaveCSS("width", "64px");
  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(create).toBeFocused();
  await expect(rail).toHaveClass(/shell-rail-expanded/);
  await create.click();
  await expect(form.locator("..")).toHaveCSS("width", "620px");
  await expect(form.getByRole("button", { name: /Select Primary Module/ })).toHaveCSS(
    "width",
    "280px",
  );
  await expect(form.getByRole("button", { name: "Continue" })).toBeDisabled();
  await form.getByRole("button", { name: /Select Primary Module/ }).click();
  await expect(page.getByRole("option")).toHaveCount(20);
  await page.getByRole("option", { name: "Deals", exact: true }).click();
  await form.getByRole("button", { name: "Continue" }).click();

  // The modules of the report, then its settings beside a preview.
  await expect(rail).toHaveCSS("width", "64px");
  await expect(page.getByRole("heading", { name: "Select Related Modules" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Untitled Report" })).toBeVisible();
  await expect(
    page.getByRole("complementary").filter({ has: page.getByRole("tab", { name: "Columns" }) }),
  ).toHaveCSS("width", "290px");
  const previewHeading = page
    .getByRole("region", { name: "Preview" })
    .getByRole("columnheader")
    .first();
  await expect(previewHeading).toHaveCSS("font-size", "12px");
  await expect(previewHeading).toHaveCSS("text-transform", "uppercase");
  await expect(previewHeading).toHaveCSS("border-right-width", "1px");
  const tick = (name: string) =>
    page
      .locator("label")
      .filter({ has: page.getByRole("checkbox", { name, exact: true }) })
      .click();
  const panel = async (section: string, work: () => Promise<void>) => {
    await page.getByRole("button", { name: `Edit ${section}`, exact: true }).click();
    await work();
    await page.getByRole("button", { name: "Done", exact: true }).click();
  };
  await panel("Columns", async () => {
    await page.getByRole("button", { name: "Clear all" }).click();
    for (const name of ["Deal Name", "Amount"]) await tick(name);
  });
  await test.step("create a number category column in the column picker", async () => {
    await panel("Columns", async () => {
      await page.getByRole("button", { name: "New Category Column" }).click();
      const dialog = page.getByRole("dialog", { name: "New Category Column" });
      await dialog.getByRole("button", { name: /Select Source Column/ }).click();
      await page.getByRole("option", { name: "Amount", exact: true }).click();
      await dialog.getByPlaceholder("Example: Age Category").fill("Amount band");
      await dialog.getByRole("button", { name: "Next" }).click();
      await dialog.getByPlaceholder("Middle Range").fill("Medium");
      await dialog.getByPlaceholder("High Range").fill("High");
      await dialog.getByRole("textbox", { name: "Range Start (≥)" }).first().fill("0");
      await dialog.getByRole("textbox", { name: "Range End (<)" }).fill("5000");
      await expect(dialog.getByRole("textbox", { name: "Range Start (≥)" }).last()).toBeDisabled();
      await dialog.getByPlaceholder("Enter default category name").fill("Other");
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(page.getByRole("checkbox", { name: "Amount band" })).toBeChecked();
    });
    await expect(page.getByRole("columnheader", { name: "Amount band" })).toBeVisible();
  });
  await panel("Row Groups", async () => {
    await tick("Stage");
    await tick("Closing Date");
    await page.getByRole("combobox", { name: "Closing Date period" }).selectOption("month");
  });
  await panel("Aggregate Columns", () => tick("Sum of Amount"));
  await expect(page.getByText("Grand Total (20)")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const save = page.getByRole("dialog", { name: "Save Report" });
  await save.getByRole("textbox", { name: "Report Name" }).fill("Pipeline");
  await save.getByRole("button", { name: /^Folder/ }).click();
  await page.getByRole("option", { name: "Deal Reports", exact: true }).click();
  await save.getByRole("button", { name: "Save", exact: true }).click();

  const report = page.getByRole("region", { name: "Report detail" });
  await expect(report.getByRole("heading", { name: "Pipeline" })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("heading", { name: "Pipeline" })).toBeVisible();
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

  await report.getByRole("button", { name: "Edit" }).click();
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
