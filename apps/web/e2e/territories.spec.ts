import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a territory takes records by its rule and by hand, until it is switched off", async ({
  page,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const bank = await createRecord(page, slug, "Accounts", {
    Account_Name: "Harbour Bank",
    Industry: "Financial Services",
  });
  await page.goto(`/crm/${slug}/settings/territories`);
  await page.getByRole("button", { name: "Get Started" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Get Started" }).click();

  const add = async (name: string, more?: () => Promise<void>) => {
    await page.getByRole("button", { name: "New Territory", exact: true }).click();
    await page.getByRole("textbox", { name: "Territory Name" }).fill(name);
    await more?.();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  };
  await add("Finance", async () => {
    await page.getByRole("checkbox", { name: /Accounts/ }).check();
    const row = page.getByRole("group", { name: "Condition 1" });
    await row.getByRole("combobox").nth(0).selectOption("Industry");
    await row.getByRole("combobox").nth(1).selectOption("equal");
    await row.getByRole("combobox").nth(2).selectOption("Financial Services");
  });
  await add("Coast");
  // The rules run over the records that were there before.
  await expect(page.getByText(/The rules last ran/)).toBeVisible();

  await page.goto(`/crm/${slug}/tab/Accounts/${bank}`);
  const card = page.getByRole("region", { name: "Territories" });
  await expect(card.getByText("Assigned by a rule")).toBeVisible();
  await card.getByRole("combobox").selectOption({ label: "Coast" });
  await card.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(card.getByRole("button", { name: "Remove from Coast" })).toBeVisible();

  await page.goto(`/crm/${slug}/tab/Accounts/list`);
  const menu = page.getByRole("combobox", { name: "Territories" });
  await menu.selectOption({ label: "Coast" });
  await expect(page.getByRole("link", { name: "Harbour Bank" })).toBeVisible();

  await page.goto(`/crm/${slug}/settings/territories`);
  await page.getByRole("button", { name: "Disable Territory Management" }).click();
  await page
    .getByRole("alertdialog")
    .or(page.getByRole("dialog"))
    .getByRole("button", { name: "Disable Territory Management" })
    .click();
  await expect(page.getByRole("button", { name: "Switch On" })).toBeVisible();
  await page.goto(`/crm/${slug}/tab/Accounts/list`);
  await expect(page.getByRole("link", { name: "Harbour Bank" })).toBeVisible();
  await expect(menu).toHaveCount(0);
});
