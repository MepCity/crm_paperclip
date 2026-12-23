import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a formula field is made in the settings and follows its record", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/settings/modules/Deals/fields`);
  await page.getByRole("button", { name: "Create and Edit Fields" }).click();
  const dialog = page.getByRole("dialog", { name: "New Custom Field" });
  await dialog.getByRole("combobox", { name: "Data type" }).selectOption({ label: "Formula" });
  await dialog.getByRole("textbox", { name: "Field label" }).fill("Double Amount");
  await dialog.getByRole("textbox", { name: "Formula", exact: true }).fill("${Amount} * 2");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "Double Amount", exact: true })).toBeVisible();

  const account = await createRecord(page, slug, "Accounts", { Account_Name: "Steel" });
  const deal = await createRecord(page, slug, "Deals", {
    Deal_Name: "Formula",
    Account_Name: { id: account },
    Stage: "Qualification",
    Closing_Date: "2026-12-31",
    Amount: 21,
  });
  await page.goto(`/crm/${slug}/tab/Deals/${deal}`);
  const details = page.locator("#main-content").last();
  await expect(details).toContainText(/Double Amount\s*42/);
  await page.getByRole("button", { name: "Edit Amount", exact: true }).first().click();
  await details.getByRole("textbox", { name: "Amount", exact: true }).fill("30");
  await details.getByRole("button", { name: "Save", exact: true }).click();
  await expect(details).toContainText(/Double Amount\s*60/);
});
