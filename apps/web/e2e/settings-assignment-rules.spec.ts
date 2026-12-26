import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { closeMenu } from "./support/menu";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("an assignment rule is built, kept, switched off and offered to imports", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/assignment-rules`);
  await page.getByRole("button", { name: "Create Assignment Rule", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Module" }).selectOption("Leads");
  await dialog.getByRole("textbox", { name: "Rule Name" }).fill("Share leads");
  await dialog.getByRole("button", { name: "Next", exact: true }).click();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Rule entry 1" })).toBeVisible();
  const entry = page.getByRole("region", { name: "Rule entry 1" });
  await entry
    .getByRole("combobox", { name: "Assign to: Add recipient" })
    .selectOption({ label: "Role: Manager" });
  await expectNoA11yViolations(page, { include: ['section[aria-label="New Assignment Rule"]'] });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/assignment-rules\/[0-9a-f-]{36}$/);
  await page.reload();
  await expect(entry.getByRole("button", { name: "Remove Role: Manager" })).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Share leads"]'] });

  const offered = async () => {
    await page.goto(`/crm/${org.slug}/tab/Leads/import`);
    await page.getByTestId("csv-input").setInputFiles({
      name: "leads.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("Last Name,Company\nOne,Acme\n"),
    });
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("How should records be handled?")).toBeVisible();
    return page.getByRole("button", { name: /Assign owners with a rule/ });
  };
  await expect(await offered()).toBeVisible();
  await page.goto(`/crm/${org.slug}/settings/assignment-rules`);
  await expect(page.getByRole("link", { name: "Share leads", exact: true })).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Assignment Rules"]'] });
  const more = page.getByRole("button", { name: "More actions for Share leads" });
  await more.click();
  await page.getByRole("menuitem", { name: "Deactivate" }).click();
  await expect(async () => {
    // A slow menu may have opened after the last try gave up on it.
    if (await page.getByRole("menu").count()) await closeMenu(page);
    await more.click();
    await expect(page.getByRole("menuitem", { name: "Activate", exact: true })).toBeVisible({
      timeout: 1_000,
    });
  }).toPass();
  await expect(await offered()).toHaveCount(0);
});

test("an unknown assignment rule is a real 404", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const missing = await page.request.get(`/crm/${org.slug}/settings/assignment-rules/missing-rule`);
  expect(missing.status()).toBe(404);
});
