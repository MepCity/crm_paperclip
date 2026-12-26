import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("an administrator writes, tests and schedules a function; a member sees none of it", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  await page.goto(`${settings}/functions`);
  await page.getByRole("button", { name: "Create Function" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Nightly report");
  await expect(dialog.getByLabel("API Name")).toHaveValue("Nightly_report");
  await dialog.getByLabel("Category").selectOption("schedule");
  await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/settings\/functions\/[0-9a-f-]{36}$/);
  const editor = page.url();

  const code = page.getByLabel("Code of the function");
  const result = page.getByRole("region", { name: "Result", exact: true });
  const run = async () => {
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Run", exact: true }).click();
  };
  await page.getByRole("button", { name: "Add argument" }).click();
  await page.getByLabel("Argument name").fill("city");
  await page.getByLabel("Default value").fill("İzmir");
  await code.fill(
    'const lead = crm.create("Leads", { Last_Name: "Yılmaz", Company: "Mep", City: city });\n' +
      'log(typeof process, typeof fetch, [].constructor.constructor("return typeof require")());\n' +
      'return crm.get("Leads", lead.id).City;',
  );
  await run();
  await expect(result.getByText('"İzmir"')).toBeVisible();
  await expect(result.getByText("undefined undefined undefined")).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Nightly report"]'] });

  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(page.getByText("Saved as version 2.")).toBeVisible();
  await code.fill("while (true) {}");
  await run();
  await expect(result.getByText("It took too long and was stopped.")).toBeVisible({
    timeout: 20_000,
  });
  await save.click();
  await expect(page.getByText("Saved as version 3.")).toBeVisible();
  await page.getByRole("button", { name: "Restore version 2" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Restore" }).click();
  await expect(code).toHaveValue(/crm\.create/);

  await page.goto(`${settings}/schedules/create`);
  await page.getByLabel("Schedule Name *").fill("Every night");
  await page
    .getByRole("combobox", { name: "Function to run *" })
    .selectOption({ label: "Nightly report" });
  await page.getByRole("spinbutton", { name: /^month/i }).click();
  await page.keyboard.type("01312099");
  await page.getByRole("combobox", { name: "Frequency" }).selectOption("monthly");
  const next = page.getByRole("region", { name: "Next runs" });
  // The 31st, then the last day of February.
  await expect(next.getByRole("listitem").nth(1)).toContainText("28");
  await expectNoA11yViolations(page, { include: ['section[aria-label="New Schedule"]'] });
  await save.click();
  await expect(page).toHaveURL(/\/settings\/schedules$/);
  const active = page.getByRole("switch", { name: "Every night is active" });
  await expect(active).toBeChecked();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Schedules"]'] });

  // The function cannot go while the schedule needs it.
  await page.goto(`${settings}/functions`);
  await page.getByRole("button", { name: "More actions for Nightly report" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(
    page.getByText(
      /A schedule, a workflow rule, a saved action, a circuit, a button or a kiosk runs this function/,
    ),
  ).toBeVisible();

  await page.goto(`${settings}/users`);
  const email = `bea-${crypto.randomUUID()}@example.test`;
  await page.getByRole("button", { name: "New User" }).click();
  const invite = page.getByRole("dialog", { name: "Invite member" });
  await invite.getByRole("textbox", { name: "Email" }).fill(email);
  await invite.getByRole("button", { name: "Create invitation" }).click();
  const link = (await invite.getByText(/\/invite\//).innerText()).trim();
  const context = await browser.newContext();
  try {
    const bea = await context.newPage();
    await bea.goto(link);
    await bea.getByRole("link", { name: "Sign up" }).click();
    await bea.getByRole("textbox", { name: "Name" }).fill("Bea Member");
    await bea.getByRole("textbox", { name: "Email" }).fill(email);
    await bea.getByLabel("Password").fill("long-password-1");
    await bea.getByRole("button", { name: "Sign up" }).click();
    await expect(bea).toHaveURL(link, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
    await bea.getByRole("button", { name: `Join ${org.name}` }).click();
    await expect(bea).toHaveURL(new RegExp(`/crm/${org.slug}`), {
      timeout: AUTH_NAVIGATION_TIMEOUT_MS,
    });
    for (const path of [
      `${settings}/functions`,
      `${settings}/functions/failures`,
      editor,
      `${settings}/schedules`,
      `${settings}/schedules/create`,
    ]) {
      await bea.goto(path);
      await expect(bea.getByText("Nightly report")).toHaveCount(0);
      await expect(bea.getByText(/not found|could not be found/i).first()).toBeVisible();
    }
  } finally {
    await context.close();
  }
});
