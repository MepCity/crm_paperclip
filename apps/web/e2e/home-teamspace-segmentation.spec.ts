import type { Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

/** Chooses `option` in a list of several choices and closes it again. */
async function pick(page: Page, name: string | RegExp, option: string) {
  await page.getByRole("button", { name }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await page.keyboard.press("Escape");
}

test("home pages, teamspaces and segments made by an administrator reach a member", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  const save = page.getByRole("button", { name: "Save", exact: true });

  await page.goto(`${settings}/home-customization/create`);
  await page.getByLabel("Name", { exact: true }).fill("Team page");
  await page
    .getByRole("combobox", { name: "Components" })
    .selectOption({ label: "Advanced Components" });
  await page.getByRole("button", { name: "Add My Open Activities" }).click();
  await expectNoA11yViolations(page, { include: ["main"] });
  await page.getByRole("button", { name: "Save and Share" }).click();
  const share = page.getByRole("dialog");
  await pick(page, "Profiles", "Standard");
  await share.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/home-customization$/);
  await expect(page.getByRole("link", { name: "Team page", exact: true })).toBeVisible();

  await page.goto(`${settings}/teamspace/create`);
  await page.getByLabel("Name", { exact: true }).fill("Field team");
  await pick(page, "Add Module", "Accounts");
  await page.getByRole("button", { name: "Create Folder" }).click();
  await page.getByRole("textbox", { name: "Name of folder New Folder" }).fill("Selling");
  await pick(page, "Add module to Selling", "Deals");
  await expectNoA11yViolations(page, { include: ["main"] });
  await save.click();
  await expect(page).toHaveURL(/teamspace$/);

  const post = async (module: string, record: Record<string, unknown>) => {
    const response = await page.request.post(`/crm/v2.2/${module}`, {
      headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
      data: { data: [record] },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).data[0].details.id as string;
  };
  const account = await post("Accounts", { Account_Name: "Best Buyer" });
  for (const Deal_Name of ["First", "Second", "Third"])
    await post("Deals", {
      Deal_Name,
      Account_Name: { id: account },
      Stage: "Qualification",
      Closing_Date: "2099-01-01",
      Amount: 90_000_000,
    });
  await page.goto(`${settings}/segmentation`);
  await page.getByRole("button", { name: "Get Started" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Buyers");
  await page.getByRole("combobox", { name: "Segmented module" }).selectOption("Accounts");
  await expectNoA11yViolations(page, { include: ["main"] });
  await save.click();
  await page.getByRole("button", { name: "Publish: Buyers" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/repeated every day/)).toBeVisible({ timeout: 30_000 });
  await page.goto(`/crm/${org.slug}/tab/Accounts/${account}`);
  const segment = page.getByRole("region", { name: "Segmentation" });
  await expect(segment.getByText("Champion")).toBeVisible();
  await expect(segment.getByText("5 – 5 – 5")).toBeVisible();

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

    // The shared page is the one a member starts with.
    await bea.goto(`/crm/${org.slug}`);
    await expect(bea.getByRole("button", { name: "Home page: Team page" })).toBeVisible();
    await expect(bea.getByRole("region", { name: "My Open Activities" })).toBeVisible();

    const menu = bea.getByRole("navigation", { name: "Main navigation" });
    await expect(menu.getByRole("link", { name: "Leads", exact: true })).toBeVisible();
    await menu.getByRole("button", { name: "Teamspace: CRM Teamspace" }).click();
    await bea
      .getByRole("dialog", { name: "Choose a teamspace" })
      .getByRole("button", { name: "Field team" })
      .click();
    await expect(menu.getByRole("button", { name: "Selling" })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Leads", exact: true })).toHaveCount(0);
    // What is not in the menu still opens: a teamspace is no right.
    await bea.goto(`/crm/${org.slug}/tab/Leads/list`);
    await expect(bea.getByRole("link", { name: "Create Lead" })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Teamspace: Field team" })).toBeVisible();

    for (const path of ["home-customization", "teamspace", "teamspace/create", "segmentation"]) {
      await bea.goto(`${settings}/${path}`);
      await expect(bea.getByText(/not found|could not be found/i).first()).toBeVisible();
    }
  } finally {
    await context.close();
  }
});
