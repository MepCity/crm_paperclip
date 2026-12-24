import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a saved action starts a circuit, and a connected workflow follows an account", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const home = `/crm/${org.slug}`;
  const settings = `${home}/settings`;
  const dialog = page.getByRole("dialog");

  // A circuit: a branch that waits for an hour, or ends.
  await page.goto(`${settings}/circuits`);
  await expectNoA11yViolations(page, { include: ['section[aria-label="Circuits"]'] });
  await page.getByRole("button", { name: "Get Started" }).click();
  await dialog.getByLabel("Circuit Name").fill("Welcome a lead");
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/settings\/circuits\/[0-9a-f-]{36}$/, {
    timeout: AUTH_NAVIGATION_TIMEOUT_MS,
  });
  const circuit = page.url();
  const panel = page.getByRole("complementary", { name: "Chosen state" });
  const add = page.getByRole("combobox", { name: "Add state" });
  await add.selectOption("branch");
  await panel.getByLabel("Row 1: path").fill("$.module");
  await panel.getByLabel("Row 1: value").fill("Leads");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "State 2" })).toContainText(
    "choose a state for every condition",
  );
  await add.selectOption("success");
  await page.getByRole("button", { name: "Branch: State 2" }).click();
  await add.selectOption("wait");
  await expectNoA11yViolations(page, { include: ['section[aria-label="Welcome a lead"]'] });
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published. New runs use this version.")).toBeVisible();

  // A run from the editor takes the other way; it waits and can be stopped.
  await page.getByRole("button", { name: "Run…" }).click();
  await dialog.getByLabel("Run name").fill("By hand");
  await dialog.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page).toHaveURL(/\/circuits\/runs\/[0-9a-f-]{36}$/, {
    timeout: AUTH_NAVIGATION_TIMEOUT_MS,
  });
  const steps = page.getByRole("region", { name: "Steps" });
  await expect(steps.getByText("waiting")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("button", { name: "Retry from where it stopped" })).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Welcome a lead"]'] });

  // The action is made once, used by a rule, and cannot go while it is used.
  await page.goto(`${settings}/actions/circuits`);
  await page.getByRole("button", { name: "New Circuit Action" }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Start the welcome");
  await dialog.getByLabel(/^Module/).selectOption("Leads");
  await dialog.getByLabel(/^Circuit/).selectOption({ label: "Welcome a lead" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row", { name: /Start the welcome/ })).toContainText("Not used");

  await page.goto(`${settings}/workflow-rules`);
  await page.getByRole("button", { name: "Create Rule" }).click();
  await dialog.getByRole("combobox", { name: "Module" }).selectOption("Leads");
  await dialog.getByRole("textbox", { name: "Rule Name" }).fill("New lead");
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  const condition = page.getByRole("region", { name: "Condition 1", exact: true });
  await condition.getByRole("radio", { name: "All records" }).check();
  await condition
    .getByRole("combobox", { name: "Instant actions: + Add action" })
    .selectOption({ label: "Start the welcome" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/workflow-rules\/[0-9a-f-]{36}$/);

  await page.goto(`${settings}/actions/circuits`);
  const row = page.getByRole("row", { name: /Start the welcome/ });
  await expect(row).toContainText("New lead");
  await row.getByRole("button", { name: "More actions for Start the welcome" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("Escape");
  await expectNoA11yViolations(page, { include: ['section[aria-label="Actions"]'] });

  await page.goto(`${home}/tab/Leads/create`);
  await page.getByLabel(/^Last Name/).fill("Yılmaz");
  await page
    .getByLabel(/^Company/)
    .first()
    .fill("Mep");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page).toHaveURL(/\/Leads\/[^/]+$/, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  await expect(async () => {
    await page.goto(`${settings}/circuits/runs`);
    const run = page.getByRole("row", { name: /Yılmaz/ });
    await expect(run).toContainText("Workflow rule", { timeout: 2_000 });
    await expect(run).toContainText("Succeeded", { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await page.goto(circuit);
  await expect(page.getByText(/use the rights of/)).toBeVisible();

  // A connected workflow makes a contact for each new account.
  await page.goto(`${settings}/connected-workflow`);
  await page.getByRole("button", { name: "Create New Connected Workflow" }).click();
  await dialog.getByLabel("Connected Workflow Name").fill("New customer");
  await dialog.getByRole("combobox").selectOption("Accounts");
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/connected-workflow\/[0-9a-f-]{36}$/, {
    timeout: AUTH_NAVIGATION_TIMEOUT_MS,
  });
  const module = page.getByRole("complementary", { name: "Selected module" });
  await page.getByRole("button", { name: "Module: Accounts" }).click();
  await module.getByRole("button", { name: "+ Add trigger" }).click();
  await module.getByRole("button", { name: "+ Create record" }).click();
  const made = module.getByRole("group", { name: "New record 1" });
  await made.getByLabel(/^Module/).selectOption("Contacts");
  await made.getByRole("group", { name: "Value 2" }).getByRole("textbox").fill("First contact");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/^Published\./)).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="New customer"]'] });

  await page.goto(`${home}/tab/Accounts/create`);
  await page
    .getByLabel(/^Account Name/)
    .first()
    .fill("Delta");
  await page.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page).toHaveURL(/\/Accounts\/[^/]+$/, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
  await expect(async () => {
    await page.goto(`${home}/tab/Contacts/list`);
    await expect(page.getByRole("link", { name: "First contact" }).first()).toBeVisible({
      timeout: 5_000,
    });
  }).toPass({ timeout: 40_000 });
});
