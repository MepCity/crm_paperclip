import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("records from before a checkbox was added count as not selected", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/settings/modules/create`);
  await page.getByRole("textbox", { name: "Plural Name" }).fill("Depots");
  await page.getByRole("textbox", { name: "Singular Name" }).fill("Depot");
  await page.getByRole("button", { name: "Save and Close" }).click();
  await expect(page.getByRole("cell", { name: "Depots", exact: true }).first()).toBeVisible();
  await page.goto(`/crm/${slug}`);
  const menu = page.getByRole("navigation", { name: "Main navigation" });
  await menu.getByRole("link", { name: "Depots", exact: true }).click();
  await expect(page).toHaveURL(/\/tab\/CustomModule\d+/);
  const listUrl = page.url();
  const [module] = listUrl.match(/CustomModule\d+/) ?? [];
  const create = async (name: string, ticked = false) => {
    await page.goto(listUrl);
    await page.getByRole("link", { name: "Create Depot", exact: true }).click();
    await page.getByRole("textbox", { name: "Depot Name", exact: true }).fill(name);
    if (ticked)
      await page.getByRole("checkbox", { name: "Heated", exact: true }).check({ force: true });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("[data-record-frame]")).toBeVisible();
  };
  await create("Old Depot");

  await page.goto(`/crm/${slug}/settings/modules/${module}/fields`);
  await page.getByRole("button", { name: "Create and Edit Fields" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Data type").selectOption({ label: "Checkbox" });
  await dialog.getByLabel("Field label").fill("Heated");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("row", { name: /Heated/ })).toHaveCount(1);
  await create("New Depot");
  await create("Warm Depot", true);

  await page.goto(listUrl);
  await expect(page.getByRole("row", { name: /Warm Depot/ })).toBeVisible();
  await page.getByText("Heated", { exact: true }).click();
  await page.getByRole("button", { name: "Selected Heated value" }).click();
  await page.getByRole("option", { name: "Not Selected", exact: true }).click();
  await page.getByRole("button", { name: "Apply Filter" }).click();
  await expect(page.getByRole("row", { name: /Warm Depot/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Old Depot/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /New Depot/ })).toBeVisible();
});
