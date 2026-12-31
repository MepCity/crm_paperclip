import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { expectThreeLineTotals, fillThreeLines, money, setVat } from "./support/line-items";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 835 });
});

async function pickAccount(page: Page) {
  await page.getByRole("button", { name: "Open Account Name lookup", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const name = await dialog.getByRole("radio").first().getAttribute("aria-label");
  if (!name) throw new Error("Missing account");
  await dialog.getByRole("row", { name }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("Quote create with lines, totals, detail, edit quantity", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await setVat(page, org.slug);
  await page.goto(moduleListDefaultPath(org.slug, "Quotes"));
  await page.getByRole("link", { name: "Create Quote", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create Quote" })).toBeVisible();

  // Validation: required Subject, Account and at least one line.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create Quote" })).toBeVisible();

  await page.getByRole("textbox", { name: "Subject", exact: true }).fill("ZZ e2e Quote");
  await pickAccount(page);
  await fillThreeLines(page);
  await expectThreeLineTotals(page);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Quotes/\\d+$`), {
    timeout: 60_000,
  });
  const grand = await expectThreeLineTotals(page);
  const parties = page.getByRole("region", { name: "Company and contact" });
  await expect(parties.getByRole("heading")).toHaveText(["Accounts"]);

  await page.getByRole("link", { name: "Edit", exact: true }).first().click();
  await page.getByLabel("Quantity 2").fill("3");
  await expect(page.locator('[data-total="grand"]')).toHaveText(money(grand + 100));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator('[data-total="grand"]')).toHaveText(money(grand + 100), {
    timeout: 60_000,
  });

  // Print preview for Quote
  await page.getByRole("button", { name: "More Options" }).click();
  const quotePopup = page.context().waitForEvent("page");
  await page.getByRole("menuitem", { name: "Print Preview" }).click();
  const quotePreview = await quotePopup;
  await expect(quotePreview).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Quotes/\\d+/print$`));
  await expect(quotePreview.locator(".print-page")).toBeVisible();
  await expect(quotePreview.getByRole("button", { name: "Print" })).toBeVisible();
  await expect(quotePreview.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect(quotePreview.getByRole("heading", { name: "ZZ e2e Quote" })).toBeVisible();
  const quotePrintClosed = quotePreview.waitForEvent("close");
  await quotePreview.getByRole("button", { name: "Cancel" }).click();
  await quotePrintClosed;
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Quotes/\\d+$`));

  // Convert Quote to Invoice
  const quoteUrl = page.url();
  await page.getByRole("button", { name: "Convert" }).first().click();
  await page.getByRole("menuitem", { name: "Invoice" }).click();
  const convertDialog = page.getByRole("alertdialog");
  await expect(convertDialog.getByRole("heading", { name: "Convert Quote" })).toBeVisible();
  await convertDialog.getByRole("button", { name: "Convert" }).click();

  // Redirected to new Invoice
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Invoices/\\d+$`), {
    timeout: 60_000,
  });
  await expect(page.getByRole("heading", { name: "ZZ e2e Quote" })).toBeVisible();
  await expect(page.locator('[data-total="grand"]')).toHaveText(money(grand + 100));
  const invoiceUrl = page.url();

  // Print preview for Invoice
  await page.getByRole("button", { name: "More Options" }).click();
  const invoicePopup = page.context().waitForEvent("page");
  await page.getByRole("menuitem", { name: "Print Preview" }).click();
  const invoicePreview = await invoicePopup;
  await expect(invoicePreview).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Invoices/\\d+/print$`));
  await expect(invoicePreview.locator(".print-page")).toBeVisible();
  await expect(invoicePreview.getByRole("heading", { name: "ZZ e2e Quote" })).toBeVisible();
  await invoicePreview.close();

  // Converting the same quote again warns and links the invoice made before, but is allowed.
  await page.goto(quoteUrl);
  await page.getByRole("button", { name: "Convert" }).first().click();
  await page.getByRole("menuitem", { name: "Invoice" }).click();
  const againDialog = page.getByRole("alertdialog");
  await expect(againDialog).toContainText("An invoice was already created from this quote.");
  await expect(againDialog.getByRole("link", { name: /ZZ e2e Quote/ })).toHaveAttribute(
    "href",
    new URL(invoiceUrl).pathname,
  );
  await againDialog.getByRole("button", { name: "Convert" }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Invoices/\\d+$`), {
    timeout: 60_000,
  });
  expect(page.url()).not.toBe(invoiceUrl);
});

test("Quote detail related lists and the exported default columns", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await setVat(page, org.slug);
  await page.goto(moduleListDefaultPath(org.slug, "Quotes"));
  await page.getByRole("link", { name: "Create Quote", exact: true }).click();
  await page.getByRole("textbox", { name: "Subject", exact: true }).fill("ZZ e2e Quote related");
  await pickAccount(page);
  await fillThreeLines(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Quotes/\\d+$`), {
    timeout: 60_000,
  });
  for (const title of ["Notes", "Attachments", "Open Activities", "Closed Activities", "Emails"]) {
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  }

  await page.goto(moduleListDefaultPath(org.slug, "Quotes"));
  await expect(page.getByRole("columnheader", { name: "Quote Owner" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Created Time" })).toHaveCount(0);
});
