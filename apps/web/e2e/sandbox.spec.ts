import type { Browser, Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

test.slow();

/** A colleague who joins through an invitation, in a browser of their own. */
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

async function addField(page: Page, slug: string, label: string) {
  await page.goto(`/crm/${slug}/settings/modules/Leads/fields`);
  await page.getByRole("button", { name: "Create and Edit Fields" }).click();
  await page.getByLabel("Field label").fill(label);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: new RegExp(label) })).toBeVisible();
}

test("a change is tried in a sandbox, deployed and seen in production", async ({
  page,
  browser,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const { bea, close } = await join(page, browser, org);
  await page.goto(`/crm/${org.slug}/settings/sandbox`);
  const intro = page.getByText(
    /^A test environment where you can evaluate new features and changes without affecting your production data\./,
  );
  await expect(intro).toBeVisible();
  await page.getByRole("button", { name: "Create New Sandbox" }).click();
  const dialog = page.getByRole("dialog", { name: "Create New Sandbox" });
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog.getByText("Enter a name.")).toBeVisible();
  await expect(dialog.getByText("Choose at least one user.")).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Trial");
  await dialog.getByRole("textbox", { name: "Access URL" }).fill("trial");
  await dialog.getByRole("button", { name: "Accessible to" }).click();
  await page.getByRole("option", { name: "Test User" }).click();
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Create", exact: true }).click();
  await expect(dialog).toBeHidden();

  // Inside: the strip, and a field of its own.
  await page.getByRole("link", { name: "Open Sandbox" }).click();
  const strip = page.getByRole("region", { name: "Sandbox" });
  await expect(strip).toContainText("You are in the sandbox “Trial”.");
  // The strip keeps its colour at night, and so do the links on it.
  const look = (mode: "day" | "night") =>
    page.request.put("/api/personal-settings/display", {
      headers: { Origin: new URL(page.url()).origin },
      data: { mode },
    });
  expect((await look("night")).ok()).toBe(true);
  await page.reload();
  await expect(strip.getByRole("link")).toHaveCount(2);
  await expectNoA11yViolations(page, { include: ['section[aria-label="Sandbox"]'] });
  expect((await look("day")).ok()).toBe(true);
  await page.reload();
  await addField(page, `${org.slug}-trial`, "Tried Out");

  // Bea is a member of production, but not on the list; the address tells her nothing.
  const answer = await bea.goto(`/crm/${org.slug}-trial`);
  expect(answer?.status()).toBe(404);
  const denied = await bea.request.get("/crm/v2.2/settings/fields?module=Leads", {
    headers: { "X-CRM-ORG": `${org.slug}-trial` },
  });
  expect(denied.status()).toBe(404);
  expect((await bea.goto(`/crm/${org.slug}/settings/sandbox`))?.status()).toBe(404);
  expect((await bea.goto(`/crm/${org.slug}/settings/copy-customization-new`))?.status()).toBe(404);
  await close();

  // The change set takes the field along with the layout that shows it.
  await strip.getByRole("link", { name: "Change Set" }).click();
  await page.getByRole("checkbox", { name: "Select Leads" }).press("Space");
  await expect(page.getByText("2 chosen")).toBeVisible();
  await page.getByRole("button", { name: "Deploy to Production" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Deploy to Production" }).click();
  await expect(page.getByText("2 changes were deployed.")).toBeVisible();
  await page.goto(`/crm/${org.slug}/settings/modules/Leads/fields`);
  await expect(page.getByRole("row", { name: /Tried Out/ })).toBeVisible();

  await page.goto(`/crm/${org.slug}/settings/sandbox`);
  await expect(page.getByText("2 changes", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Actions for Trial" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("button", { name: "Actions for Trial" })).toHaveCount(0);
  await expect(intro).toBeVisible();
  expect((await page.goto(`/crm/${org.slug}-trial`))?.status()).toBe(404);
  ignoreFailedResponses(pageErrors, [404]);
});

test("one organization takes the setup of another", async ({ page }) => {
  await signUpNewUser(page);
  const source = await createOrganization(page);
  await page.goto("/orgs/new");
  const target = await createOrganization(page);
  await addField(page, source.slug, "From Source");
  await addField(page, target.slug, "Goes Away");

  await page.goto(`/crm/${target.slug}/settings/copy-customization-new`);
  await page.getByRole("button", { name: "Receive Customization" }).click();
  await page.getByRole("button", { name: "Generate Copy Customization Key" }).click();
  const key = await page.getByRole("textbox", { name: "Copy Customization Key" }).inputValue();
  expect(key.length).toBeGreaterThan(40);

  await page.goto(`/crm/${source.slug}/settings/copy-customization-new`);
  await page.getByRole("button", { name: "Send Customization" }).click();
  const field = page.getByRole("textbox", { name: "Copy Customization Key" });
  await field.fill("wrong");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "not valid" })).toBeVisible();
  await field.fill(key);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Yes, Proceed" }).click();
  await expect(page.getByText(`Your setup was sent to “${target.name}”.`)).toBeVisible();

  await page.goto(`/crm/${target.slug}/settings/copy-customization-new`);
  await expect(page.getByText(`“${source.name}” sent its setup`)).toBeVisible();
  await page.getByRole("button", { name: "Delete My Setup and Copy" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete My Setup and Copy" })
    .click();
  await expect(page.getByText(`The setup of “${source.name}” was taken over`)).toBeVisible();
  await page.getByRole("tab", { name: "Copy Customization History" }).click();
  await expect(page.getByRole("row", { name: /Received.*Completed/ })).toBeVisible();
  await page.goto(`/crm/${target.slug}/settings/modules/Leads/fields`);
  await expect(page.getByRole("row", { name: /From Source/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Goes Away/ })).toHaveCount(0);
});
