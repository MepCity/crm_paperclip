import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "@crm/core/format";
import { expectNoA11yViolations } from "./support/a11y";
import { installApp, openApp } from "./support/apps";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("account-based marketing: setup, segment, results, the account, and a member without the right", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}`;
  const main = page.getByRole("main");
  const post = async (module: string, record: Record<string, unknown>) => {
    const response = await page.request.post(`/crm/v2.2/${module}`, {
      headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
      data: { data: [record] },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).data[0].details.id as string;
  };
  const account = await post("Accounts", { Account_Name: "Best Buyer", Employees: 100_000 });
  const today = zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE);
  for (const Deal_Name of ["First", "Second", "Third"])
    await post("Deals", {
      ...{ Deal_Name, Account_Name: { id: account }, Stage: "Closed Won" },
      ...{ Closing_Date: today, Amount: 90_000_000 },
    });

  await page.goto(base);
  await installApp(page, "ABM");
  await openApp(page, "ABM");
  await expect(page).toHaveURL(/\/abm$/);
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).getByRole("link"),
  ).toHaveText(["Account-Based Marketing"]);
  await expectNoA11yViolations(page, { include: ["main"] });
  await main.getByRole("button", { name: "Set Up" }).click();
  await main.getByRole("checkbox", { name: "Use Firmographics" }).check();
  const save = main.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(main.getByRole("alert")).toContainText("Firmographics: Enter 2 to 5 labels");
  for (const [number, name, operator] of [
    [1, "Huge", "is greater than or equal to"],
    [2, "Other", "is less than"],
  ] as const) {
    const label = main.getByRole("group", { name: `Conditions of label ${number}` });
    await label.getByRole("textbox", { name: `Name of label ${number}` }).fill(name);
    await label.getByRole("combobox", { name: "Field 1" }).selectOption({ label: "Employees" });
    await label.getByRole("combobox", { name: "Operator 1" }).selectOption({ label: operator });
    await label.getByLabel("Value 1").fill("100000");
  }
  await expectNoA11yViolations(page, { include: ["main"] });
  await save.click();
  await expect(main.getByText(/repeated every day/)).toBeVisible({ timeout: 30_000 });

  await main.getByRole("button", { name: "New Segment" }).click();
  const dialog = page.getByRole("dialog", { name: "New Segment" });
  await dialog.getByLabel("Name", { exact: true }).fill("Focus");
  await dialog.getByRole("checkbox", { name: /^Huge/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await main.getByRole("link", { name: "Focus" }).click();
  await expect(main.getByRole("tab", { name: "Results" })).toBeVisible();
  await expect(main.getByText("3 won, 0 lost")).toBeVisible();
  await expectNoA11yViolations(page, { include: ["main"] });
  await main.getByRole("tab", { name: "Accounts" }).click();
  await main.getByRole("checkbox", { name: "Select Best Buyer" }).check();
  await expect(main.getByRole("button", { name: "Export" })).toBeVisible();
  await expectNoA11yViolations(page, { include: ["main"] });
  await main.getByRole("link", { name: "Best Buyer" }).click();
  const card = page.getByRole("region", { name: "Account-Based Marketing" });
  await expect(card.getByText("Champion")).toBeVisible();
  await expect(card.getByRole("link", { name: "Focus" })).toBeVisible();

  await page.goto(`${base}/tab/Accounts/list`);
  const list = page.locator(".module-list-page");
  const filter = list.getByRole("checkbox", { name: "ABM Segments", exact: true });
  await filter.scrollIntoViewIfNeeded();
  await filter.check({ force: true });
  await list.getByRole("textbox", { name: "ABM Segments value" }).fill("Focus");
  await list.getByRole("button", { name: "Apply Filter" }).click();
  await expect(list.locator("tbody tr")).toHaveCount(1);
  await expect(list.getByRole("link", { name: "Best Buyer" })).toBeVisible();

  // The menu at the top left goes back to the CRM.
  await page.goto(`${base}/abm`);
  await openApp(page, "CRM");
  await expect(page).toHaveURL(new RegExp(`${base}$`));

  await page.goto(`${base}/settings/users`);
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
    await expect(bea).toHaveURL(new RegExp(base), { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
    const menu = bea.getByRole("navigation", { name: "Main navigation" });
    await expect(menu.getByRole("link", { name: "Accounts", exact: true })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Account-Based Marketing" })).toHaveCount(0);
    for (const path of ["abm", "abm/setup"]) {
      await bea.goto(`${base}/${path}`);
      await expect(bea.getByTestId("access-denied")).toBeVisible();
    }
  } finally {
    await context.close();
  }
});
