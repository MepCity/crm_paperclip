import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a made module saves an address, displays it and filters records by its city", async ({
  page,
}) => {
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
  expect(module).toBeDefined();

  await page.goto(`/crm/${slug}/settings/modules/${module}/fields`);
  await page.getByRole("button", { name: "Create and Edit Fields" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Data type").selectOption({ label: "Address" });
  await dialog.getByLabel("Field label").fill("Delivery location");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("row", { name: /Delivery location/ })).toHaveCount(1);

  for (const [name, city] of [
    ["North Depot", "Ankara"],
    ["South Depot", "Izmir"],
  ] as const) {
    await page.goto(listUrl);
    await page.getByRole("link", { name: "Create Depot", exact: true }).click();
    await page.getByRole("textbox", { name: "Depot Name", exact: true }).fill(name);
    const address = page.getByRole("group", { name: "Delivery location", exact: true });
    await address.getByRole("textbox", { name: "Street Address" }).fill("Market Street");
    await address.getByRole("textbox", { name: "City" }).fill(city);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator('[data-detail-field="Delivery_Location"]').last()).toContainText(
      `Market Street, ${city}`,
    );
  }

  await page.goto(listUrl);
  await expect(page.getByRole("row", { name: /North Depot/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /South Depot/ })).toBeVisible();
  await page.getByText("Delivery location - City", { exact: true }).click();
  await page.getByRole("textbox", { name: "Delivery location - City value" }).fill("Ankara");
  await page.getByRole("button", { name: "Apply Filter" }).click();
  await expect(page.getByRole("row", { name: /South Depot/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /North Depot/ })).toBeVisible();
});
