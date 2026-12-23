import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a scoring rule gives its points to a new lead", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/settings/scoring-rules`);
  await page.getByRole("button", { name: "New Scoring Rule" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Scoring Rule" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Steel");
  await dialog.getByRole("combobox", { name: "Type" }).selectOption("manual");
  await dialog.getByRole("button", { name: /Module/ }).click();
  await page.getByRole("listbox").getByRole("option", { name: "Leads", exact: true }).click();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page).toHaveURL(/scoring-rules\/.+/);
  await page.getByRole("combobox", { name: "Field 1" }).selectOption({ label: "Company" });
  await page.getByRole("combobox", { name: "Operator 1" }).selectOption("contains");
  await page.getByRole("textbox", { name: "Value 1" }).fill("Steel");
  await page.getByRole("spinbutton", { name: "Points" }).fill("30");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/scoring-rules\/(?!new)[0-9a-f-]+$/);

  const id = await createRecord(page, slug, "Leads", { Last_Name: "Kaya", Company: "Steel Ltd" });
  await page.goto(`/crm/${slug}/tab/Leads/${id}`);
  await expect(page.locator("#main-content").last()).toContainText(/Positive Score\s*30/);
});
