import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { assertNoPageErrors, expect, test } from "./support/test";

test("Home opens the components at once", async ({ page, pageErrors }) => {
  await signUpNewUser(page);
  await createOrganization(page);
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expect(page.getByTestId("home-canvas")).toBeVisible();
  await expect(page.getByTestId("home-onboarding")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Home page: Manager's Home" })).toBeVisible();
  const more = page.getByRole("button", { name: "More options", exact: true });
  await expect(more).toHaveCSS("width", "32px");
  await expect(more).toHaveCSS("height", "32px");
  await expect(more.locator("svg")).toHaveCSS("width", "16px");
  await expect(page.getByText("Last 4 Quarters Performance Overview").first()).toBeVisible();
  assertNoPageErrors(pageErrors);
});

test("Open activities are completed on the classic page, with the columns a person chose", async ({
  page,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await createRecord(page, slug, "Tasks", {
    Subject: "Call the port",
    Due_Date: "2024-03-10",
    Status: "Not Started",
  });
  await page.getByRole("button", { name: /^Home page: / }).click();
  await page.getByRole("menuitemradio", { name: "Classic View" }).click();
  const activities = page.getByRole("region", { name: "My Open Activities" });
  const row = activities.getByRole("row", { name: /Call the port/ });
  await expect(row).toContainText("Status:");

  await activities.getByRole("button", { name: "Preferences" }).click();
  await page.getByRole("menuitem", { name: "Tasks", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Manage Columns" });
  await expect(dialog.getByRole("checkbox", { name: "Subject *" })).toBeDisabled();
  await dialog.getByText("Status", { exact: true }).click();
  await Promise.all([
    page.waitForResponse((response) => response.request().method() === "POST" && response.ok()),
    dialog.getByRole("button", { name: "Save" }).click(),
  ]);
  await expect(row).not.toContainText("Status:");

  const total = page
    .getByRole("region", { name: "My Open Tasks" })
    .getByText("Total Records")
    .locator("strong");
  const before = Number(await total.innerText());
  await row.hover();
  await row.getByRole("button", { name: "Mark as Completed: Call the port" }).click();
  await expect(row).toHaveCount(0);
  // The list beside it leaves out the completed task too.
  await expect(total).toHaveText(String(before - 1));
  assertNoPageErrors(pageErrors);
});
