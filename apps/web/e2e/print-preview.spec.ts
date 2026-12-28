import { signUpNewUser } from "./support/auth";
import { LEADS_MODULE, moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test.describe("Record and list printing", () => {
  test.beforeEach(async ({ context, page }) => {
    await page.setViewportSize({ width: 1512, height: 771 });
    await context.addInitScript(() => {
      (window as unknown as { __printCalls: number }).__printCalls = 0;
      window.print = () => {
        (window as unknown as { __printCalls: number }).__printCalls += 1;
      };
    });
  });

  test("Leads record More Options opens Print Preview; Print prints the sheet and Cancel closes the tab", async ({
    page,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await page.goto(moduleListDefaultPath(org.slug, LEADS_MODULE));
    const link = page.locator("table tbody tr").first().getByRole("link").first();
    await expect(link).toBeVisible({ timeout: 15_000 });
    await link.click();
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    const detailUrl = page.url();

    await page.getByRole("button", { name: "More Options", exact: true }).click();
    const opened = page.context().waitForEvent("page");
    await page.getByRole("menuitem", { name: "Print Preview" }).click();
    const preview = await opened;
    await expect(preview).toHaveURL(/\/print$/);
    const printPage = preview.locator('[data-print-kind="record"]');
    await expect(printPage).toBeVisible();
    await expect(printPage.getByRole("heading", { level: 2 }).first()).toBeVisible();
    await expect(preview.getByRole("navigation")).toHaveCount(0);
    const toolbar = printPage.locator(".print-page__toolbar");
    await expect(toolbar).toHaveCSS("width", "250px");
    const chooser = toolbar.getByRole("combobox", { name: "Select a Template Category" });
    await expect(chooser).toHaveValue("");
    await expect(chooser).toHaveCSS("width", "150px");
    await expect(chooser).toHaveCSS("height", "34px");

    // Only the sheet is present on paper.
    await preview.emulateMedia({ media: "print" });
    await expect(toolbar).toBeHidden();
    expect((await printPage.boundingBox())?.x).toBe(0);
    await preview.emulateMedia({ media: null });

    await printPage.getByRole("button", { name: "Print" }).click();
    expect(
      await preview.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls),
    ).toBe(1);

    const closed = preview.waitForEvent("close");
    await printPage.getByRole("button", { name: "Cancel" }).click();
    await closed;
    await expect(page).toHaveURL(detailUrl);
  });

  test("Leads list Actions → Print View → Print Default view shows the view as a table", async ({
    page,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await page.goto(moduleListDefaultPath(org.slug, LEADS_MODULE));
    await expect(page.locator("table tbody tr").first()).toBeVisible({ timeout: 15_000 });
    const rowCount = await page.locator("table tbody tr").count();

    await page.getByRole("button", { name: "Actions", exact: true }).click();
    await page.getByRole("menuitem", { name: "Print View" }).hover();
    await page.getByRole("menuitem", { name: "Print Default view" }).click();
    await expect(page).toHaveURL(/\/tab\/Leads\/print\?viewId=/);
    const printPage = page.locator('[data-print-kind="list"]');
    await expect(printPage.locator("table tbody tr")).toHaveCount(rowCount);

    await printPage.getByRole("button", { name: "Print" }).click();
    expect(
      await page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls),
    ).toBe(1);
    await printPage.getByRole("button", { name: "Close" }).click();
    await expect(page).toHaveURL(/\/tab\/Leads\/list/);
  });
});
