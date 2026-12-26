import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleRecordEditPath, moduleRecordPath } from "./support/crm-paths";
import { money } from "./support/line-items";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

async function createRecord(
  page: Page,
  org: string,
  module: string,
  data: Record<string, unknown>,
) {
  const response = await page.request.post(`/crm/v2.2/${module}`, {
    headers: { "X-CRM-ORG": org, Origin: new URL(page.url()).origin },
    data: { data: [data] },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const body = await response.json();
  return String(body.data[0].details.id);
}

const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true });
const conflict = (page: Page) =>
  page.getByRole("dialog", { name: "This record changed while you were editing" });

test("two quote editors merge different lines and resolve a concurrent edit to the same line", async ({
  page,
  context,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const account = await createRecord(page, slug, "Accounts", { Account_Name: "Example account" });
  const product = await createRecord(page, slug, "Products", {
    Product_Name: "Example product",
    Unit_Price: 100,
  });
  const line = { Product_Name: { id: product }, List_Price: 100, Quantity: 2 };
  const id = await createRecord(page, slug, "Quotes", {
    Subject: "Concurrent quote",
    Account_Name: { id: account },
    Quoted_Items: [line, line],
  });
  const detail = moduleRecordPath(slug, "Quotes", id);
  const edit = moduleRecordEditPath(slug, "Quotes", id);
  const other = await context.newPage();

  await Promise.all([page.goto(edit), other.goto(edit)]);
  await page.getByLabel("Quantity 1").fill("5");
  await other.getByLabel("Quantity 2").fill("7");
  await save(page).click();
  await expect(page).toHaveURL(detail);
  await save(other).click();
  await expect(other).toHaveURL(detail);
  await expect(other.locator('[data-total="grand"]')).toHaveText(money(1200));

  await Promise.all([page.goto(edit), other.goto(edit)]);
  await page.getByLabel("Quantity 1").fill("6");
  await other.getByLabel("Quantity 1").fill("8");
  await save(other).click();
  await expect(other).toHaveURL(detail);
  await save(page).click();
  await expect(conflict(page)).toContainText("Example product");
  await expect(conflict(page)).toContainText("Quantity");
  await expect(conflict(page).getByRole("button", { name: "Save with my choices" })).toBeDisabled();
  await conflict(page)
    .getByRole("radio", { name: /Use your value for/ })
    .check();
  await conflict(page).getByRole("button", { name: "Save with my choices" }).click();
  await expect(page).toHaveURL(detail);
  await expect(page.locator('[data-total="grand"]')).toHaveText(money(1300));
  ignoreFailedResponses(pageErrors, [409]);
});

test("a contact inline editor keeps its draft and guard when returning from a conflict", async ({
  page,
  context,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const id = await createRecord(page, slug, "Contacts", {
    Last_Name: "Concurrent contact",
    Phone: "1234567890",
  });
  const other = await context.newPage();
  const detail = moduleRecordPath(slug, "Contacts", id);
  const edit = moduleRecordEditPath(slug, "Contacts", id);
  await Promise.all([page.goto(detail), other.goto(edit)]);
  const row = page.locator('[data-detail-field="Phone"]').first();
  await row.getByRole("button", { name: "Edit Phone", exact: true }).click();
  await row.getByRole("textbox").fill("1234567891");
  await other.getByRole("textbox", { name: "Phone", exact: true }).fill("1234567892");
  await save(other).click();
  await expect(other).toHaveURL(detail);

  await row.getByRole("button", { name: "Save" }).click();
  await expect(conflict(page)).toContainText("1234567892");
  await conflict(page).getByRole("button", { name: "Back to editing" }).click();
  await expect(row.getByRole("textbox")).toHaveValue("1234567891");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(conflict(page)).toBeVisible();
  await conflict(page).getByRole("radio", { name: "Use the current value for Phone" }).check();
  await conflict(page).getByRole("button", { name: "Save with my choices" }).click();
  await expect(row).toContainText("1234567892");
  ignoreFailedResponses(pageErrors, [409]);
});
