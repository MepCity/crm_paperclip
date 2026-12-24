import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { assertNoPageErrors, expect, test } from "./support/test";

test("Home opens the components at once", async ({ page, pageErrors }) => {
  await signUpNewUser(page);
  await createOrganization(page);
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect(page.getByTestId("home-canvas")).toBeVisible();
  await expect(page.getByTestId("home-onboarding")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Home page: Manager's Home" })).toBeVisible();
  await expect(page.getByText("Last 4 Quarters Performance Overview").first()).toBeVisible();
  assertNoPageErrors(pageErrors);
});
