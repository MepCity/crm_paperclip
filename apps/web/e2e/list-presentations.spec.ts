import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a list keeps its presentation through a reload and the way back from a record", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(moduleListDefaultPath(org.slug, "Campaigns"));
  const tile = (name: string) => page.getByRole("button", { name: `${name} presentation` });

  await tile("Sheet").click();
  await expect(page).toHaveURL(/presentation=sheet/);
  const grid = page.getByRole("grid");
  await expect(grid.getByRole("gridcell").first()).toBeVisible();
  await page.reload();
  await expect(grid).toBeVisible();
  await grid.getByRole("link").first().click();
  await expect(grid).toHaveCount(0);
  await page.goBack();
  await expect(tile("Sheet")).toHaveAttribute("aria-pressed", "true");

  await tile("Chart").click();
  await expect(page.getByRole("combobox", { name: "Group By" })).toHaveValue("Created_Time");
  await expect(page.getByRole("button", { name: "Sort", exact: true })).toBeDisabled();

  await tile("Timeline").click();
  await expect(page.getByRole("region", { name: "Campaigns timeline" })).toBeVisible();

  await tile("Split").click();
  await page
    .getByRole("region", { name: "Campaigns", exact: true })
    .getByRole("button")
    .nth(1)
    .click();
  await expect(page).toHaveURL(/record=\d+/);

  // Without anything in the address the last choice in this module decides.
  await page.goto(moduleListDefaultPath(org.slug, "Campaigns"));
  await expect(tile("Split")).toHaveAttribute("aria-pressed", "true");
});
