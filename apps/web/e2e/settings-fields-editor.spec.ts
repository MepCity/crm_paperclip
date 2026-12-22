import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

test("admin creates, hides, deletes and restores a custom field; stale editor keeps values", async ({
  page,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/modules/Leads/fields`);
  await page.getByRole("button", { name: "Create and Edit Fields" }).click();
  await page.getByLabel("Field label").fill("Fax Note");
  await page.getByRole("button", { name: "Save" }).click();
  const row = page.getByRole("row", { name: /Fax Note/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Custom");

  await page.getByRole("button", { name: "Remove Fax Note from the layout" }).click();
  await expect(page.getByRole("button", { name: "Add Fax Note to the layout" })).toBeVisible();
  await page.getByRole("button", { name: "Add Fax Note to the layout" }).click();
  await expect(page.getByRole("button", { name: "Remove Fax Note from the layout" })).toBeVisible();

  // Stale editor: open it, change the schema elsewhere, then save.
  await page.getByRole("button", { name: "Edit Fax Note" }).click();
  await page.getByLabel("Field label").fill("Fax Note 2");
  const origin = new URL(page.url()).origin;
  const read = await page.request.get("/crm/v2.2/settings/fields?module=Leads", {
    headers: { "X-CRM-ORG": org.slug },
  });
  const { revision } = await read.json();
  const bump = await page.request.patch("/crm/v2.2/settings/modules/Leads", {
    headers: { "X-CRM-ORG": org.slug, Origin: origin },
    data: {
      expectedRevision: revision,
      command: { type: "module.patch", properties: { pluralLabel: "Prospects" } },
    },
  });
  expect(bump.ok()).toBe(true);
  await page.getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("Refresh");
  await expect(page.getByLabel("Field label")).toHaveValue("Fax Note 2");
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Fax Note 2/ })).toBeVisible();

  await page.getByRole("button", { name: "Delete Fax Note 2" }).click();
  const warning = page.getByRole("alertdialog");
  await expect(warning).toContainText("values already in the records are kept");
  await warning.getByRole("button", { name: "Delete Field" }).click();
  await page.getByRole("button", { name: "Restore Fax Note 2" }).click();
  await expect(page.getByRole("button", { name: "Delete Fax Note 2" })).toBeVisible();
  ignoreFailedResponses(pageErrors, [409]);
});

test("an added pick list is used on the form, the record page and a view", async ({ page }) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/modules/Leads/fields`);
  await page.getByRole("button", { name: "Create and Edit Fields" }).click();
  await page.getByRole("combobox", { name: "Data type" }).selectOption({ label: "Pick List" });
  await page.getByLabel("Field label").fill("Region");
  await page.getByRole("textbox", { name: "Option 1" }).fill("North");
  await page.getByRole("textbox", { name: "Option 2" }).fill("South");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Region/ })).toBeVisible();

  await page.goto(`/crm/${org.slug}/tab/Leads/create`);
  await page.getByLabel("Last Name", { exact: true }).fill("Regional");
  await page.getByLabel("Company", { exact: true }).fill("Region Co");
  await page.locator("#record-form-Region").click();
  await page.getByRole("option", { name: "South" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator('[data-detail-field="Region"]').last()).toContainText("South");

  await page.goto(`/crm/${org.slug}/tab/Leads/list`);
  await page.getByRole("button", { name: "Custom views" }).click();
  await page.getByRole("menuitem", { name: "New Custom View" }).click();
  const dialog = page.getByRole("dialog", { name: "New Custom View" });
  await dialog.getByLabel("Enter Custom View Name").fill("Southern");
  await dialog.getByRole("button", { name: /Add condition/ }).click();
  await dialog.getByLabel("Field 1").selectOption({ label: "Region" });
  await dialog.getByLabel("Value 1").selectOption({ label: "South" });
  await dialog
    .getByRole("list", { name: "Available columns" })
    .getByRole("button", { name: "Region", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/custom-view/);
  await expect(page.getByRole("table").first().getByRole("row")).toHaveCount(2);
  await expect(page.getByRole("row", { name: /Regional/ })).toContainText("South");
});
