import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a second pipeline offers only its own stages to a new deal", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/settings/pipelines`);
  await page.getByRole("button", { name: "Create New Pipeline" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Pipeline" });
  await dialog.getByRole("textbox", { name: "Pipeline Name" }).fill("Renewals");
  await dialog.getByRole("button", { name: "Stages", exact: true }).click();
  for (const name of ["Needs Analysis", "Closed Won"])
    await page.getByRole("option", { name, exact: true }).click();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("row", { name: /Renewals.*Needs Analysis → Closed Won/ }),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: /^Standard/ })).toBeVisible();

  await page.goto(`/crm/${slug}/tab/Deals/create`);
  await page.getByRole("button", { name: /Pipeline/ }).click();
  await page.getByRole("option", { name: "Renewals", exact: true }).click();
  await page.getByRole("button", { name: /^Stage/ }).click();
  await expect(page.getByRole("option", { name: "Needs Analysis", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Qualification", exact: true })).toHaveCount(0);
});
