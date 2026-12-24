import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { assertNoPageErrors, expect, test } from "./support/test";

test("Home offers its pages and no setup introduction", async ({ page, pageErrors }) => {
  await signUpNewUser(page);
  await createOrganization(page);
  await expect(page.getByTestId("home-canvas")).toBeVisible();
  await expect(page.getByTestId("home-onboarding")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Skip", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Home page: Manager's Home" }).click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(4);
  await page.getByRole("menuitemradio", { name: "Classic View" }).click();
  await expect(page.getByRole("button", { name: "Home page: Classic View" })).toBeVisible();
  await expect(page.getByTestId("home-preview")).toHaveCount(0);
  assertNoPageErrors(pageErrors);
});
