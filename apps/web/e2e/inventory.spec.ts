import { createStandardManagerUser } from "@crm/core/testing";
import type { Page } from "@playwright/test";
import { signIn, signUpNewUser } from "./support/auth";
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
  // The seeded quote taxes two of its lines although their products carry other taxes. The order is
  // a new document, so it takes today's rate of Vat, 0 %, and not the one stored with the quote.
  await expect(grand(page)).toHaveText(money(2545));
  await save(page, org.slug, "SalesOrders");
  await expect(grand(page)).toHaveText(money(2545));
  await page.getByRole("button", { name: "More Options" }).click();
  const opened = page.context().waitForEvent("page");
  await page.getByRole("menuitem", { name: "Print Preview" }).click();
  const preview = await opened;
  await expect(preview.locator(".print-page")).toContainText(subject);

  // A template of one's own is offered beside the ready one, and the server writes the PDF.
  await page.goto(`/crm/${org.slug}/settings/templates?type=inventory`);
  await expect(page.getByText("Sales Order Template")).toBeVisible();
  const made = await page.request.post("/crm/v2.2/settings/inventory_templates", {
    headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
    data: {
      module: "Sales_Orders",
      name: "Short order",
      folderId: null,
      definition: {
        kind: "text",
        page: {
          paper: "A4",
          landscape: false,
          margins: { top: 15, right: 15, bottom: 15, left: 15 },
          textSize: 13,
          color: "#222222",
        },
        text: `Order of \${Sales_Orders.Subject}\n\${Products.Product_Name}`,
        numbers: true,
      },
    },
  });
  expect(made.status(), await made.text()).toBe(200);
  await preview.reload();
  await expect(preview.locator(".print-page")).toContainText(subject);
  await preview
    .getByRole("combobox", { name: "Select a Template Category" })
    .selectOption({ label: "Short order" });
  await expect(preview.locator(".print-page")).toContainText(`Order of ${subject}`);
  const downloading = preview.waitForEvent("download");
  await preview.getByRole("button", { name: "Download PDF" }).click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await downloading).createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).subarray(0, 5).toString()).toBe("%PDF-");
  await preview.close();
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
  await expect(page.getByText("Reduced - 8.0 %")).toBeVisible();
});

test("a restricted member and another organization get no stock module they may not use", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const api = (client: Page, slug: string) => {
    const headers = { "X-CRM-ORG": slug, Origin: new URL(client.url()).origin };
    return async (method: string, path: string, data?: unknown) => {
      const response = await client.request.fetch(`/crm/${path}`, { method, headers, data });
      return { status: response.status(), text: await response.text() };
    };
  };
  const admin = api(page, org.slug);
  const create = async (call: typeof admin, module: string, fields: unknown) => {
    const { status, text: body } = await call("POST", `v2.2/${module}`, { data: [fields] });
    expect(status, body).toBeLessThan(300);
    return (JSON.parse(body) as { data: { details: { id: string } }[] }).data[0]?.details.id ?? "";
  };
  const document = async (call: typeof admin, module: string, items: string) => {
    const account = await create(call, "Accounts", { Account_Name: "ZZ guarded buyer" });
    const product = await create(call, "Products", {
      Product_Name: `ZZ part ${crypto.randomUUID()}`,
      Unit_Price: 5,
    });
    return create(call, module, {
      Subject: "ZZ guarded",
      Account_Name: { id: account },
      [items]: [{ Product_Name: { module: "Products", id: product }, Quantity: 1, List_Price: 5 }],
    });
  };
  const vendor = await create(admin, "Vendors", { Vendor_Name: "ZZ guarded vendor" });
  const order = await document(admin, "Sales_Orders", "Ordered_Items");
  const quote = await document(admin, "Quotes", "Quoted_Items");

  const profiles = JSON.parse((await admin("GET", "v9/settings/profiles")).text).profiles as {
    id: string;
    kind: string;
  }[];
  const path = `v9/settings/profiles/${profiles.find((one) => one.kind === "standard")?.id}`;
  const { permissions } = JSON.parse((await admin("GET", path)).text).profile;
  permissions.modules.Vendors = { view: false, create: false, edit: false, delete: false };
  permissions.modules.Sales_Orders = { view: true, create: false, edit: false, delete: false };
  const restricted = await admin("PUT", path, { permissions });
  expect(restricted.status, restricted.text).toBe(200);

  const member = await createStandardManagerUser(org.slug);
  const context = await browser.newContext();
  const user = await context.newPage();
  const strangerContext = await browser.newContext();
  const stranger = await strangerContext.newPage();
  try {
    await signIn(user, member);
    const call = api(user, org.slug);
    const own = await document(call, "Quotes", "Quoted_Items");
    const taxes = { taxes: [{ name: "Vat", percentage: 1 }] };
    const status = async (...request: Parameters<typeof call>) => (await call(...request)).status;
    expect({
      vendor: await status("GET", `v2.2/Vendors/${vendor}`),
      vendors: await status("POST", "v2.2/Vendors/bulk", { view_id: "", page: 1, per_page: 10 }),
      othersOrder: await status("GET", `v2.2/Sales_Orders/${order}`),
      othersQuote: await status("POST", `v2.2/Quotes/${quote}/actions/convert?target=Invoices`),
      ownQuote: await status("POST", `v2.2/Quotes/${own}/actions/convert?target=Sales_Orders`),
      taxes: await status("PUT", "v2.2/org/taxes", taxes),
      export: await status("POST", "v2.2/Vendors/actions/export", { fields: "all" }),
    }).toEqual({
      vendor: 403,
      vendors: 403,
      othersOrder: 404,
      othersQuote: 404,
      ownQuote: 403,
      taxes: 403,
      export: 403,
    });
    const found = await call("POST", "v2.2/actions/search", { text: "ZZ guarded" });
    expect(found.status, found.text).toBe(200);
    expect(found.text).toContain(own);
    expect(found.text).not.toContain(vendor);
    expect(found.text).not.toContain(order);

    await user.goto(`/crm/${org.slug}/tab/Quotes/${own}`);
    await user.getByRole("button", { name: "Convert" }).first().click();
    await expect(user.getByRole("menuitem", { name: "Invoice", exact: true })).toBeVisible();
    await expect(user.getByRole("menuitem", { name: "Sales Order", exact: true })).toHaveCount(0);
    await user.goto(moduleListDefaultPath(org.slug, "Vendors"));
    await expect(user.getByTestId("access-denied")).toBeVisible();
    await expect(user.getByRole("link", { name: "Vendors", exact: true })).toHaveCount(0);
    await user.goto(`/crm/${org.slug}/tab/SalesOrders/${order}/print`);
    await expect(user.locator("body")).not.toContainText("ZZ guarded");
    await user.goto(`/crm/${org.slug}/settings/taxes`);
    await expect(user.getByRole("button", { name: "Add tax" })).toHaveCount(0);

    await signUpNewUser(stranger);
    const other = api(stranger, (await createOrganization(stranger)).slug);
    expect((await other("GET", `v2.2/Vendors/${vendor}`)).status).toBe(404);
    expect((await other("GET", `v2.2/Sales_Orders/${order}`)).status).toBe(404);
    expect(
      (await other("POST", `v2.2/Sales_Orders/${order}/actions/convert?target=Invoices`)).status,
    ).toBe(404);
    const outside = api(stranger, org.slug);
    expect((await outside("GET", "v2.2/org/taxes")).status).toBeGreaterThanOrEqual(400);
    expect((await outside("PUT", "v2.2/org/taxes", taxes)).status).toBeGreaterThanOrEqual(400);
  } finally {
    await context.close();
    await strangerContext.close();
  }
});

test("orders and price books come in from a CSV file, and a rule acts on an order", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const importCsv = async (tab: string, body: string) => {
    await page.goto(`/crm/${org.slug}/tab/${tab}/import`);
    await expect(page.getByRole("heading", { name: /^Import / }).first()).toBeVisible();
    await page
      .getByTestId("csv-input")
      .setInputFiles({ name: "stock.csv", mimeType: "text/csv", buffer: Buffer.from(body) });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("radio", { name: /Add as new/ }).check({ force: true });
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page.getByTestId("count-added")).toHaveText("1", { timeout: 15_000 });
    await expect(page.getByTestId("count-failed")).toHaveText("0");
  };
  await importCsv("Vendors", "Vendor Name,Email\nZZ csv vendor,v@example.test\n");
  await importCsv("PriceBooks", "Price Book Name,Active,Pricing Model\nZZ csv book,true,Flat\n");
  await importCsv(
    "PurchaseOrders",
    "Subject,Vendor Name,Status\nZZ csv order,ZZ csv vendor,Created\n",
  );

  await page.goto(`/crm/${org.slug}/settings/workflow-rules`);
  await page.getByRole("button", { name: "Create Rule", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Module" }).selectOption("Sales_Orders");
  await dialog.getByRole("textbox", { name: "Rule Name" }).fill("Large orders");
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  const condition = page.getByRole("region", { name: "Condition 1", exact: true });
  await condition.getByRole("radio", { name: "Records matching certain conditions" }).check();
  await condition.getByRole("combobox", { name: "Field 1" }).selectOption("Grand_Total");
  await condition
    .getByRole("combobox", { name: "Operator 1" })
    .selectOption({ label: "is greater than" });
  await condition.getByLabel("Value 1").fill("100");
  await condition
    .getByRole("combobox", { name: "Instant actions: + Add action" })
    .selectOption("field_update");
  await condition.getByRole("combobox", { name: "Field", exact: true }).selectOption("Description");
  await condition.getByRole("textbox", { name: "Value", exact: true }).fill("Set by the rule");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/workflow-rules\/[0-9a-f-]{36}$/);

  for (const [subject, quantity, described] of [
    ["ZZ small", "1", false],
    ["ZZ large", "20", true],
  ] as const) {
    await open(page, org.slug, "SalesOrders", "Sales Order");
    await text(page, "Subject").fill(subject);
    await pickFirst(page, "Account Name");
    await addLine(page, 1, quantity, "10");
    await save(page, org.slug, "SalesOrders");
    await expect(page.getByRole("heading", { name: subject })).toBeVisible();
    await expect(page.getByText("Set by the rule")).toHaveCount(described ? 1 : 0);
  }
});

test("the quote form frames its line table and saves a completed row beside an empty one", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 771 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await open(page, org.slug, "Quotes", "Quote");
  await text(page, "Subject").fill("Line item layout");
  await pickFirst(page, "Account Name");
  await expect(page.getByRole("button", { name: "Copy Address" })).toBeVisible();
  const order = page.getByRole("heading", { name: "Order Information", exact: true });
  await expect(order).toBeVisible();
  const editor = page.getByTestId("line-item-editor");
  const table = editor.getByRole("table", { name: "Quoted Items" });
  await expect(editor).toHaveCSS("border-top-left-radius", "8px");
  await expect(table.getByRole("row")).toHaveCount(2);
  const description = table.getByPlaceholder("Description");
  await expect(description).toBeVisible();
  await expect(description).toHaveCSS("width", "324px");
  await expect(description).toHaveCSS("height", "64px");
  await expect(table.getByRole("textbox", { name: "Product Name 1" })).toHaveCSS("height", "34px");
  await expect(table.getByRole("textbox", { name: "Quantity 1" })).toHaveCSS("width", "89px");
  await expect(table.getByRole("columnheader", { name: "Serial Number" })).toHaveCSS(
    "width",
    "170px",
  );
  await expect(table.getByRole("columnheader", { name: "Product Name" })).toHaveCSS(
    "height",
    "33px",
  );
  await expect(editor.getByRole("button", { name: "Add row" })).toHaveCSS("height", "32px");
  await expect(editor.locator('[data-total="order"]')).toHaveText("TL 0");
  await expect(editor.locator(".line-items__totals > div").first()).toHaveCSS("height", "56px");
  await expect(table.getByRole("columnheader", { name: "Product Name" })).toHaveCSS(
    "border-left-width",
    "0px",
  );

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByText("Add at least one line item.")).toBeVisible();
  await expect(table.getByRole("alert")).toHaveCount(0);
  await addLine(page, 2, "2", "100");
  await save(page, org.slug, "Quotes");
  await expect(page.getByTestId("line-item-table").getByRole("row")).toHaveCount(2);
  await expect(grand(page)).toHaveText(money(200));
});
