import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a wizard runs a bound query and a custom button before saving", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const settings = `/crm/${slug}/settings`;
  const save = page.getByRole("button", { name: "Save", exact: true });
  await createRecord(page, slug, "Leads", { Last_Name: "Existing lead", Company: "North" });

  await page.goto(`${settings}/queries/new?name=Matching%20leads&apiName=Matching_leads`);
  await page.getByRole("radio", { name: "Query text" }).check();
  await page
    .getByRole("textbox", { name: "Query text" })
    .fill("SELECT Last_Name FROM Leads WHERE Company = {{company}}");
  await save.click();
  await expect(page).toHaveURL(/\/settings\/queries\/[\da-f-]+$/);

  await page.goto(`${settings}/functions`);
  await page.getByRole("button", { name: "Create Function" }).click();
  const functionDialog = page.getByRole("dialog");
  await functionDialog.getByLabel("Name", { exact: true }).fill("Check form");
  await functionDialog.getByLabel("Category").selectOption("button");
  await functionDialog.getByRole("button", { name: "Save" }).click();
  await page.getByLabel("Code of the function").fill('return "Checked the form";');
  await save.click();
  await expect(page.getByText("Saved as version 2.")).toBeVisible();

  await page.addInitScript(() => localStorage.setItem("crm-wizard-tour", "1"));
  await page.goto(`${settings}/wizard/create?module=Leads&name=Lead%20review`);
  await page.getByRole("button", { name: "Add Screen" }).click();
  await page.getByRole("button", { name: "Open screen" }).click();
  await page.getByRole("tab", { name: "Components" }).click();
  await page.getByRole("button", { name: "Query", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Query", exact: true })
    .selectOption({ label: "Matching leads" });
  await page.getByRole("combobox", { name: /company/ }).selectOption({ label: "Company" });
  await page.getByRole("button", { name: "Custom Button", exact: false }).click();
  await page.getByLabel("Button name").fill("Check");
  await page
    .getByRole("combobox", { name: /Function to run/ })
    .selectOption({ label: "Check form" });
  await page.getByRole("button", { name: /Add button/i }).click();
  await page.getByLabel("Button name").fill("Finish");
  await page.getByLabel("Use this button to save the record").check();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Save Wizard" }).click();
  await expect(page).toHaveURL(/\/settings\/wizard\/[\da-f-]+$/);
  const wizard = new URL(page.url()).pathname.split("/").at(-1);
  await page.goto(`/crm/${slug}/tab/Leads/create?wizard=${wizard}`);
  await page.getByRole("textbox", { name: "Company", exact: true }).fill("North");
  await page.getByRole("textbox", { name: "Last Name" }).fill("New lead");
  await expect(page.getByRole("cell", { name: "Existing lead" })).toBeVisible();
  await page.getByRole("button", { name: "Check", exact: true }).click();
  const result = page.getByRole("dialog", { name: "Check" });
  await expect(result.getByText("Checked the form")).toBeVisible();
  await result.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(page).toHaveURL(/\/tab\/Leads\/\d+$/);
});
