import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { money } from "./support/line-items";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 835 });
});

const SAVED = { timeout: 60_000 };
const saved = (slug: string, tab: string) => new RegExp(`/crm/${slug}/tab/${tab}/\\d+$`);
const grand = (page: Page) => page.locator('[data-total="grand"]');
const text = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

async function open(page: Page, slug: string, tab: string, singular: string) {
  await page.goto(moduleListDefaultPath(slug, tab));
  await page.getByRole("link", { name: `Create ${singular}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: `Create ${singular}` })).toBeVisible();
}
async function save(page: Page, slug: string, tab: string) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(saved(slug, tab), SAVED);
}
/** Takes the first record a lookup window offers and returns its name. */
async function pickFirst(page: Page, field: string): Promise<string> {
  await page.getByRole("button", { name: `Open ${field} lookup`, exact: true }).click();
  const dialog = page.getByRole("dialog");
  const name = await dialog.getByRole("radio").first().getAttribute("aria-label");
  if (!name) throw new Error(`No record offered for ${field}`);
  await dialog.getByRole("row", { name }).click();
  // The account window takes the row itself; the general one asks to confirm it.
  const done = dialog.getByRole("button", { name: "Done", exact: true });
  if (field !== "Account Name") await done.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  return name;
}
async function addLine(page: Page, row: number, quantity: string, price: string) {
  await page.getByRole("button", { name: "Add row" }).click();
  await page.getByRole("textbox", { name: `Product Name ${row}` }).fill("Product 001");
  await page.locator(".line-items__menu-item", { hasText: "Product 001" }).click();
  await page.getByLabel(`Quantity ${row}`).fill(quantity);
  await page.getByLabel(`List Price ${row}`).fill(price);
}
async function convert(page: Page, target: string) {
  await page.getByRole("button", { name: "Convert" }).first().click();
  await page.getByRole("menuitem", { name: target, exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Convert" }).click();
}

test("a quote becomes a sales order and an invoice, each once and linked", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await open(page, org.slug, "Quotes", "Quote");
  await text(page, "Subject").fill("ZZ e2e Agreed");
  await pickFirst(page, "Account Name");
  await addLine(page, 1, "2", "100");
  await save(page, org.slug, "Quotes");
  const quote = page.url();

  await convert(page, "Sales Order");
  await expect(page).toHaveURL(saved(org.slug, "SalesOrders"), SAVED);
  await expect(page.getByRole("heading", { name: "ZZ e2e Agreed" })).toBeVisible();
  await expect(grand(page)).toHaveText(money(200));
  await convert(page, "Invoice");
  await expect(page).toHaveURL(saved(org.slug, "Invoices"), SAVED);
  await expect(grand(page)).toHaveText(money(200));
  // The invoice links back to its order, the order to its quote.
  await page.getByRole("link", { name: "ZZ e2e Agreed", exact: true }).first().click();
  await expect(page).toHaveURL(saved(org.slug, "SalesOrders"), SAVED);
  await expect(page.getByRole("link", { name: "Edit", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Convert" })).toHaveCount(0);
  await page.goto(quote);
  await expect(page.getByRole("link", { name: "Edit", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Convert" })).toHaveCount(0);
  await expect(page.locator("#related-list-sales-orders")).toContainText("ZZ e2e Agreed");
});

test("a sales order takes over its quote; print preview shows it", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await open(page, org.slug, "SalesOrders", "Sales Order");
  const subject = await pickFirst(page, "Quote Name");
  await expect(text(page, "Subject")).toHaveValue(subject);
  await expect(page.getByLabel("Quantity 1")).not.toHaveValue("");
  // The seeded quote taxes two of its lines although their products carry other taxes.
  await expect(grand(page)).toHaveText(money(2936.5));
  await save(page, org.slug, "SalesOrders");
  await expect(grand(page)).toHaveText(money(2936.5));
  await page.getByRole("link", { name: "Print Preview" }).first().click();
  await expect(page.locator(".print-page")).toContainText(subject);
});

test("a price book prices a purchase order line by quantity", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await open(page, org.slug, "PriceBooks", "Price Book");
  await text(page, "Price Book Name").fill("ZZ e2e Bulk");
  await page.getByRole("button", { name: /Pricing Model/ }).click();
  await page.getByRole("option", { name: "Flat" }).click();
  await text(page, "From Range 1").fill("1");
  await text(page, "To Range 1").fill("10");
  await text(page, "Discount (%) 1").fill("0");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await text(page, "From Range 2").fill("10");
  await text(page, "To Range 2").fill("50");
  await text(page, "Discount (%) 2").fill("50");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("This range overlaps another one. Start at 11.")).toBeVisible();
  await text(page, "From Range 2").fill("11");
  await save(page, org.slug, "PriceBooks");
  await expect(page.getByRole("table", { name: "Pricing Details" })).toContainText("50");

  await open(page, org.slug, "Vendors", "Vendor");
  await text(page, "Vendor Name").fill("ZZ e2e Supplier");
  await save(page, org.slug, "Vendors");
  await expect(page.getByRole("heading", { name: "ZZ e2e Supplier" })).toBeVisible();

  await open(page, org.slug, "PurchaseOrders", "Purchase Order");
  await text(page, "Subject").fill("ZZ e2e Purchase");
  await pickFirst(page, "Vendor Name");
  await addLine(page, 1, "1", "1");
  await page.getByRole("button", { name: "Choose Price Book 1" }).click();
  await page.getByRole("button", { name: /ZZ e2e Bulk/ }).click();
  await expect(page.getByLabel("List Price 1")).not.toHaveValue("1");
  const read = async () =>
    Number(
      (await page.getByLabel("List Price 1").inputValue()).replace(/\./g, "").replace(",", "."),
    );
  const full = await read();
  await page.getByLabel("Quantity 1").fill("20");
  await expect.poll(read).toBeCloseTo(full / 2, 6);
  await save(page, org.slug, "PurchaseOrders");
  await expect(grand(page)).toHaveText(money(full * 10));
});

test("an administrator edits the taxes and a product offers them", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/taxes`);
  await page.getByRole("button", { name: "Add tax" }).click();
  await text(page, "Tax name 3").fill("Reduced");
  await text(page, "Rate 3 (%)").fill("8");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Taxes saved")).toBeVisible();
  await page.reload();
  await expect(text(page, "Tax name 3")).toHaveValue("Reduced");
  await open(page, org.slug, "Products", "Product");
  await page.getByRole("button", { name: /^Tax\b/ }).click();
  await expect(page.getByText("Reduced - 8 %")).toBeVisible();
});
