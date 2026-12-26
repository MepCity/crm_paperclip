import { signUpNewUser } from "./support/auth";
import { LEADS_MODULE } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("creates and publishes a form template through its mapping", async ({ page }) => {
  await page.setViewportSize({ width: 1450, height: 900 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/canvas?tab=templates`);
  await page.getByRole("button", { name: "Create Form Template", exact: true }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Module Name", exact: true })
    .selectOption(LEADS_MODULE);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Use Ready-made", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Name of the design", exact: true })
    .fill("Intake template");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Yes, Select Modules", exact: true }).click();
  await page.getByRole("checkbox", { name: "Leads · Standard", exact: true }).check();
  await page.getByRole("button", { name: "Proceed to map", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Mapping", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const publish = page.getByRole("button", { name: "Publish", exact: true });
  await expect(publish).toBeDisabled();
  await page.getByRole("button", { name: "Map field Company", exact: true }).press("Shift+F10");
  await expect(page.getByRole("combobox", { name: "Mapped field", exact: true })).toHaveValue(
    "Company",
  );
  await page
    .getByRole("dialog", { name: "Map field Company", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await page.getByRole("button", { name: "Save Leads", exact: true }).click();
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(
    page.getByRole("button", { name: "Unsync from Template", exact: true }),
  ).toBeVisible();
  await page.locator("button.ce-tool[title=Close]").click();
  await expect(page.getByRole("link", { name: "Intake template", exact: true })).toBeVisible();
});
