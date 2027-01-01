import { signUpNewUser } from "./support/auth";
import { LEADS_MODULE, moduleCreatePath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("publishes a form for one profile and uses the standard form below 640 pixels", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1450, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/canvas?tab=form`);
  await page.getByRole("button", { name: "Create Form Page" }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Module Name" })
    .selectOption(LEADS_MODULE);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Use Blank" }).click();
  await page.locator(".ce-left").getByRole("button", { name: "Company", exact: true }).click();
  await page.getByRole("textbox", { name: "Name of the design" }).fill("Lead form");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Design saved", { exact: true })).toBeAttached();
  await page.locator("button.ce-tool[title=Close]").click();
  await page.getByRole("switch", { name: /Lead form/ }).press("Space");
  await expect(page.getByRole("alert").first()).toContainText("Last Name");

  await page.getByRole("link", { name: "Lead form" }).click();
  await page.locator(".ce-left").getByRole("button", { name: "Last Name", exact: true }).click();
  // The message of the first save may still be there.
  const message = page.getByText("Design saved", { exact: true });
  await expect(message).toHaveCount(0, { timeout: 15_000 });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(message).toBeAttached();
  await page.locator("button.ce-tool[title=Close]").click();
  await page.getByRole("switch", { name: /Lead form/ }).press("Space");
  await expect(page.getByRole("switch", { name: /Lead form/ })).toBeChecked();
  await page.getByRole("button", { name: "Assign to profiles" }).click();
  await page.getByLabel("Page for Administrator").selectOption({ label: "Lead form" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.goto(moduleCreatePath(org.slug, LEADS_MODULE));
  const designed = page.locator(".canvas-form");
  await expect(designed).toBeVisible();
  await designed.getByRole("textbox", { name: "Company" }).fill("Form company");
  await designed.getByRole("textbox", { name: "Last Name" }).fill("Form record");

  // Another view of the form keeps what was typed, and is remembered.
  await page.getByRole("button", { name: "Lead form", exact: true }).click();
  await expect(page.getByRole("menuitemradio", { name: "Lead form" })).toBeChecked();
  await page.getByRole("menuitemradio", { name: "Standard View" }).click();
  await expect(designed).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Last Name" })).toHaveValue("Form record");
  await page.getByRole("button", { name: "Standard View", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Lead form" }).click();
  await expect(designed.getByRole("textbox", { name: "Company" })).toHaveValue("Form company");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Form record", { exact: true }).first()).toBeVisible();

  await page.setViewportSize({ width: 639, height: 900 });
  await page.goto(moduleCreatePath(org.slug, LEADS_MODULE));
  await expect(page.getByRole("textbox", { name: "Last Name" })).toBeVisible();
  await expect(page.locator(".canvas-form")).toHaveCount(0);
});
