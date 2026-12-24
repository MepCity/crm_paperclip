import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a workflow rule built by clicking acts on a new record", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/workflow-rules`);
  await page.getByRole("button", { name: "Create Rule", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Module" }).selectOption("Leads");
  await dialog.getByRole("textbox", { name: "Rule Name" }).fill("Bursa leads");
  await dialog.getByRole("button", { name: "Next", exact: true }).click();

  const condition = page.getByRole("region", { name: "Condition 1", exact: true });
  await condition.getByRole("radio", { name: "Records matching certain conditions" }).check();
  await condition.getByRole("combobox", { name: "Field 1" }).selectOption("Company");
  await condition.getByRole("combobox", { name: "Operator 1" }).selectOption("contains");
  await condition.getByRole("textbox", { name: "Value 1" }).fill("Mep");
  const add = condition.getByRole("combobox", { name: "Instant actions: + Add action" });
  await add.selectOption("field_update");
  await condition.getByRole("combobox", { name: "Field", exact: true }).selectOption("Description");
  await condition.getByRole("textbox", { name: "Value", exact: true }).fill("Set by the rule");
  await add.selectOption("email");
  await condition.getByRole("textbox", { name: "Subject" }).fill("Hello");
  await expectNoA11yViolations(page, { include: ['section[aria-label="New Workflow Rule"]'] });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/workflow-rules\/[0-9a-f-]{36}$/);
  const rule = page.url();

  await page.goto(`/crm/${org.slug}/tab/Leads/create`);
  await page.getByRole("textbox", { name: "Company", exact: true }).fill("Mep City");
  await page.getByRole("textbox", { name: "Last Name", exact: true }).fill("Yılmaz");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/tab\/Leads\/\d+/);
  const frame = page.locator("[data-record-frame]");
  await frame.getByRole("tab", { name: "Timeline" }).click();
  await expect(frame.getByText(/Description changed from — to Set by the rule/)).toBeVisible();
  await expect(frame.getByText(/by Bursa leads/)).toBeVisible();

  await page.goto(rule);
  const log = page.getByRole("region", { name: "Execution log" });
  await expect(log.getByRole("link", { name: /Yılmaz/ })).toBeVisible();
  await expect(log.getByText(/no mail account is connected/)).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Bursa leads"]'] });

  await page.getByRole("link", { name: "Back to rules" }).click();
  const list = page.getByRole("region", { name: "Workflow Rules", exact: true });
  await expect(list.getByRole("link", { name: "Bursa leads" })).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Workflow Rules"]'] });
  await list.getByRole("tab", { name: "Usage" }).click();
  await expect(list.getByRole("columnheader", { name: "Last run" })).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Workflow Rules"]'] });
  await list.getByRole("tab", { name: "Rules" }).click();
  await page.getByRole("button", { name: "More actions for Bursa leads" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(list.getByRole("link", { name: "Bursa leads" })).toHaveCount(0);
  await expect(list.getByRole("link", { name: "Big Deal Rule" })).toBeVisible();
});

test("an unknown workflow rule is a real 404", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const missing = await page.request.get(`/crm/${org.slug}/settings/workflow-rules/missing-rule`);
  expect(missing.status()).toBe(404);
});
