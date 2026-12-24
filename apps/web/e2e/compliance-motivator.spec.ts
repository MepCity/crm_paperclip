import type { Browser, Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a person consents on a public page, is locked and then erased", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings/compliance`;
  await page.goto(settings);
  await page.getByRole("button", { name: "Enable GDPR Compliance" }).click();
  await page.getByRole("tab", { name: "Preferences" }).click();
  await page.getByRole("combobox", { name: /^Kind of Phone/ }).selectOption("sensitive");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("The settings were saved.")).toBeVisible();
  await expectNoA11yViolations(page, { include: ["main"] });

  const id = await createRecord(page, org.slug, "Contacts", {
    Last_Name: "Lovelace",
    Email: `ada-${crypto.randomUUID()}@example.test`,
  });
  const record = `/crm/${org.slug}/tab/Contacts/${id}`;
  await page.goto(record);
  const section = page.getByRole("region", { name: "Data Privacy" });
  const dialog = page.getByRole("dialog");
  await section.getByRole("button", { name: "Change", exact: true }).click();
  await dialog.getByRole("radio", { name: /^Consent/ }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await section.getByRole("button", { name: "Create Consent Link" }).click();
  await expect(dialog.getByText(/The link is not sent by itself/)).toBeVisible();
  await dialog.getByRole("button", { name: "Create Link", exact: true }).click();
  const address = await dialog.getByRole("textbox", { name: "Address" }).inputValue();
  await dialog.getByRole("button", { name: "Close" }).last().click();

  const visitor = await browser.newContext();
  try {
    const open = await visitor.newPage();
    const { pathname } = new URL(address);
    await open.goto(pathname);
    await expect(open.getByText("Lovelace")).toHaveCount(0);
    await expectNoA11yViolations(open, { include: ["main"] });
    await open.getByRole("button", { name: "I Agree" }).click();
    await expect(open.getByRole("button", { name: "I Agree" })).toHaveCount(0);
    // The used link and one that never existed look the same.
    await open.goto(pathname);
    const used = await open.locator("main").innerText();
    await open.goto(pathname.replace(/[^/]+$/, "x".repeat(43)));
    expect(await open.locator("main").innerText()).toBe(used);
  } finally {
    await visitor.close();
  }

  await page.reload();
  await expect(section.getByText(/^Obtained/).first()).toBeVisible();
  await section.getByRole("button", { name: "Lock for Processing" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Lock for Processing" }).click();
  await expect(page.getByText("This record is locked for processing")).toBeVisible();
  await expectNoA11yViolations(page, { include: ['section[aria-label="Data Privacy"]'] });

  await section.getByRole("button", { name: "Erase Person" }).click();
  await dialog.getByText("I know that this cannot be undone").click();
  await dialog.getByRole("button", { name: "Erase for Good" }).click();
  await expect(dialog.getByText("The person was erased")).toBeVisible();
  expect((await page.request.get(record)).status()).toBe(404);
});

test("records fill a target and a game that a member follows", async ({ page, browser }) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  const { bea, close } = await join(page, browser, org);
  try {
    await page.goto(`${settings}/motivator`);
    await page.getByRole("button", { name: "Enable Motivator" }).click();
    const dialog = page.getByRole("dialog");
    const save = dialog.getByRole("button", { name: "Save" });
    await page.getByRole("button", { name: "New KPI" }).click();
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("New leads");
    await dialog.getByRole("combobox", { name: "Module" }).selectOption({ label: "Leads" });
    await save.click();
    await expect(page.getByRole("cell", { name: "New leads", exact: true })).toBeVisible();

    await createRecord(page, org.slug, "Leads", { Last_Name: "Hopper", Company: "Navy" });
    await page.getByRole("tab", { name: "Targets" }).click();
    await page.getByRole("button", { name: "New Target" }).click();
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("One lead");
    await dialog.getByRole("combobox", { name: "KPI" }).selectOption({ label: "New leads" });
    await dialog.getByRole("spinbutton", { name: "Target 1" }).fill("1");
    await save.click();
    await expect(
      page.getByRole("region", { name: "One lead" }).getByText("Achieved", { exact: true }).last(),
    ).toBeVisible();

    await page.getByRole("tab", { name: "Games" }).click();
    await page.getByRole("button", { name: "New Game" }).click();
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("Race");
    await dialog.getByRole("button", { name: /KPIs that give points/ }).click();
    await page.getByRole("option", { name: "New leads" }).click();
    await page.keyboard.press("Escape");
    await dialog.getByRole("button", { name: /^Players/ }).click();
    const people = page.getByRole("listbox").getByRole("option");
    await expect(people).toHaveCount(2);
    await people.first().click();
    await people.last().click();
    await page.keyboard.press("Escape");
    // The placeholder colour of the shared choice belongs to the design tokens.
    await expectNoA11yViolations(page, {
      include: ["[role=dialog]"],
      exclude: ["[data-part=empty-value]"],
    });
    await save.click();
    await expect(page.getByRole("link", { name: "Race" })).toBeVisible();

    await page.getByRole("tab", { name: "TV Channels" }).click();
    await page.getByRole("button", { name: "New Channel" }).click();
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("Hall");
    await dialog.getByLabel("Seconds 1").fill("5");
    await dialog.getByRole("button", { name: "Add Slide" }).click();
    await dialog.getByRole("combobox", { name: "Slide 2 shows" }).selectOption("Game");
    await dialog.getByText("Everyone in the organization can open it").click();
    await expectNoA11yViolations(page, { include: ["[role=dialog]"] });
    await save.click();
    await expect(page.getByRole("link", { name: "Hall" })).toBeVisible();

    await bea.goto(`/crm/${org.slug}/motivator`);
    await bea.getByRole("link", { name: "Hall" }).click();
    await expect(bea.getByRole("heading", { level: 2, name: "New leads" })).toBeVisible();
    await expectNoA11yViolations(bea, { include: ["main"] });
    await expect(bea.getByRole("heading", { level: 2, name: "Race" })).toBeVisible();

    await bea.goto(`/crm/${org.slug}`);
    await bea.getByRole("link", { name: "Motivator" }).click();
    await bea.getByRole("link", { name: "Race" }).click();
    const board = bea.getByRole("region", { name: "Scoreboard" });
    await expect(board.getByRole("row")).toHaveCount(3);
    await expect(board.getByText("You", { exact: true })).toBeVisible();
    await expectNoA11yViolations(bea, { include: ["main"] });
    for (const path of ["motivator", "compliance"]) {
      await bea.goto(`${settings}/${path}`);
      await expect(bea.getByText(/not found|could not be found/i).first()).toBeVisible();
    }
  } finally {
    await close();
  }
});

async function join(page: Page, browser: Browser, org: { slug: string; name: string }) {
  await page.goto(`/crm/${org.slug}/settings/users`);
  const email = `bea-${crypto.randomUUID()}@example.test`;
  await page.getByRole("button", { name: "New User" }).click();
  const invite = page.getByRole("dialog", { name: "Invite member" });
  await invite.getByRole("textbox", { name: "Email" }).fill(email);
  await invite.getByRole("button", { name: "Create invitation" }).click();
  const link = (await invite.getByText(/\/invite\//).innerText()).trim();
  const context = await browser.newContext();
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
  return { bea, close: () => context.close() };
}
