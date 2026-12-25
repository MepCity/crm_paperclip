import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("joined reports preview, run, reopen and export the two report bands", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const list = `/crm/${org.slug}/tab/Reports`;
  const detail = page.getByRole("region", { name: "Report detail" });
  const save = async (name: string) => {
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Save Report" });
    await dialog.getByRole("textbox", { name: "Report Name" }).fill(name);
    await dialog.getByRole("button", { name: /^Folder/ }).click();
    await page.getByRole("option", { name: "Account and Contact Reports", exact: true }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(detail.getByRole("heading", { name })).toBeVisible();
  };
  const source = async (name: string) => {
    await page.goto(list);
    await page.getByRole("button", { name: "Create Report", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Create.* Report$/ });
    await dialog.getByRole("button", { name: /Select Primary Module/ }).click();
    await page.getByRole("option", { name: "Accounts", exact: true }).click();
    await dialog.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await save(name);
    return page.url();
  };
  const first = await source("Account overview");
  await source("Account comparison");
  const created = await page.request.post("/crm/v2.2/Accounts", {
    headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
    data: { data: [{ Account_Name: "Joined report fixture" }] },
  });
  expect(created.ok()).toBe(true);
  await page.goto(`${first}/edit`);
  await page.getByRole("button", { name: "Joined Report", exact: true }).click();
  const join = page.getByRole("dialog", { name: "Create Joined Report" });
  await expect(join.getByRole("option", { name: "Account overview" })).toHaveCount(0);
  await join
    .getByRole("combobox", { name: "Report 2" })
    .selectOption({ label: "Account comparison" });
  await join.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("heading", { name: "Untitled Joined Report" })).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "REPORT 2 - ACCOUNT COMPARISON" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const table = page.getByRole("table");
  await expect(
    table.getByRole("columnheader", { name: "REPORT 1 - ACCOUNT OVERVIEW" }),
  ).toBeVisible();
  await save("Combined accounts");

  await page.reload();
  await expect(
    table.getByRole("columnheader", { name: "REPORT 2 - ACCOUNT COMPARISON" }),
  ).toBeVisible();
  await expect(table.getByRole("rowheader", { name: "Grand Total" })).toBeVisible();
  await expect(table.getByText("Joined report fixture").first()).toBeVisible();
  await expect(detail.getByRole("button", { name: "Filter", exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Create Chart" })).toHaveCount(0);

  await page.setViewportSize({ width: 800, height: 900 });
  const shared = table.locator("thead tr").first().getByRole("columnheader").first();
  const before = await shared.boundingBox();
  if (!before) throw new Error("Shared group header missing");
  const scrolled = await table.locator("..").evaluate((scroller) => {
    scroller.scrollLeft = 150;
    return scroller.scrollLeft;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect((await shared.boundingBox())?.x).toBeCloseTo(before.x, 0);

  await detail.getByRole("button", { name: "Edit", exact: true }).click();
  const started = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "CSV, as shown" }).click();
  const download = await started;
  expect(download.suggestedFilename()).toBe("Combined accounts.csv");
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const [bandRow] = Buffer.concat(chunks).toString("utf8").split("\n");
  expect(bandRow).toContain("REPORT 1 - ACCOUNT OVERVIEW");
  expect(bandRow).toContain("REPORT 2 - ACCOUNT COMPARISON");

  await page.goto(first);
  await expect(detail.getByRole("heading", { name: "Account overview" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: /REPORT 1/ })).toHaveCount(0);
});
