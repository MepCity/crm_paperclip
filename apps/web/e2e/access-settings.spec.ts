import type { Locator, Page } from "@playwright/test";
import { AUTH_NAVIGATION_TIMEOUT_MS, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

const PASSWORD = "long-password-1";

/** Opens a react-aria select by its label and picks an option. */
async function pick(page: Page, scope: Locator, label: string | RegExp, option: string) {
  await scope.getByRole("button", { name: label }).first().click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("administrator manages profiles, roles, groups and sharing", async ({
  page,
  browser,
  pageErrors,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page, { name: "Ada Admin" });
  const org = await createOrganization(page, "Access Org");
  const base = `/crm/${org.slug}/settings`;

  // Navigation entries exist for an administrator.
  await page.goto(`${base}/users`);
  for (const name of ["Profiles", "Roles and Sharing"]) {
    await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
  }
  // Groups and Data Sharing Settings are tabs, not menu entries; the old route redirects.
  const userTabs = page.getByRole("navigation", { name: "Users and groups" });
  for (const name of ["Users", "Groups", "Activate Users"]) {
    await expect(userTabs.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await page.goto(`${base}/members`);
  await expect(page).toHaveURL(`${base}/users`);

  // Profiles: the two system profiles, then a clone.
  await page.goto(`${base}/profiles`);
  await expect(page.getByRole("link", { name: "Administrator" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Standard", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New Profile" }).click();
  let dialog = page.getByRole("dialog", { name: "New Profile" });
  await dialog.getByRole("textbox", { name: "Profile name" }).fill("Support");
  await pick(page, dialog, /Clone from/, "Standard");
  await dialog.getByRole("button", { name: "Create profile" }).click();
  await expect(page.getByRole("heading", { name: "Profile: Support" })).toBeVisible();
  // Duplicate name is refused with the server message.
  await page.getByRole("button", { name: "Clone" }).click();
  dialog = page.getByRole("dialog", { name: "Clone" });
  await dialog.getByRole("textbox", { name: "Profile name" }).fill("support");
  await dialog.getByRole("button", { name: "Create profile" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await page.keyboard.press("Escape");
  // Left anchor menu and the Reports / Analytics / Import rows.
  const anchors = page.getByRole("navigation", { name: "Profile permissions" });
  for (const name of ["Basic", "Import/Export", "Send Email", "Tools", "Other"]) {
    await expect(anchors.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(anchors.getByRole("link", { name: "Administrator Level" })).toBeVisible();
  for (const name of ["Reports", "Analytics", "Import Records"]) {
    await expect(page.getByRole("switch", { name, exact: true })).toBeVisible();
  }
  // Custom profile edit: remove Leads delete through the action-summary dropdown.
  await page.getByRole("button", { name: "Leads actions: View, Create, Edit, Delete" }).click();
  await page.getByRole("checkbox", { name: "Leads: Delete" }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Leads actions: View, Create, Edit", exact: true }),
  ).toBeVisible();
  // The module toggle switches the whole module off and on.
  // The switch input is visually hidden, so it is operated from the keyboard.
  await page.getByRole("switch", { name: "Campaigns", exact: true }).focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Campaigns", exact: true })).not.toBeChecked();
  // System profiles have no Edit button (Standard included).
  await page.goto(`${base}/profiles`);
  await page.getByRole("link", { name: "Standard", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Profile: Standard" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  // The Administrator profile is read-only.
  await page.goto(`${base}/profiles`);
  await page.getByRole("link", { name: "Administrator" }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);

  // Roles: create under Manager, root cannot be deleted.
  await page.goto(`${base}/roles`);
  const roleTabs = page.getByRole("navigation", { name: "Roles and sharing" });
  await expect(roleTabs.getByRole("link", { name: "Roles", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(roleTabs.getByRole("link", { name: "Data Sharing Settings" })).toBeVisible();
  await expect(page.getByRole("link", { name: "CEO" })).toBeVisible();
  await page.getByRole("button", { name: "New Role" }).click();
  dialog = page.getByRole("dialog", { name: "New role" });
  await dialog.getByRole("textbox", { name: "Role name" }).fill("Sales Rep");
  await pick(page, dialog, /Reporting To/, "Manager");
  await dialog.getByRole("button", { name: "Save role" }).click();
  await expect(page.getByRole("heading", { name: "Sales Rep" })).toBeVisible();
  await expect(page.getByText("Manager", { exact: true })).toBeVisible();
  await page.goto(`${base}/roles`);
  await page.getByRole("link", { name: "CEO" }).click();
  await expect(page.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);

  // Groups: empty state, create with a user member.
  await page.goto(`${base}/groups`);
  await expect(page.getByText("No groups have been created")).toBeVisible();
  await page.getByRole("button", { name: "Create Group" }).click();
  dialog = page.getByRole("dialog", { name: "Create group" });
  await dialog.getByRole("textbox", { name: "Group name" }).fill("Sales Team");
  await pick(page, dialog, /Group member/, "Ada Admin");
  await dialog.getByRole("button", { name: "Add member" }).click();
  await expect(dialog.getByText("User: Ada Admin")).toBeVisible();
  await dialog.getByRole("button", { name: "Save group" }).click();
  await expect(page.getByRole("cell", { name: "Sales Team", exact: true })).toBeVisible();

  // Data sharing: change a default, then add a sharing rule.
  await page.goto(`${base}/data-sharing`);
  await expect(page.getByRole("cell", { name: "Private (owner can view)" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: /Leads default access/ }).click();
  await page.getByRole("option", { name: "Public (Read only)" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Edit returns once the change is stored; a reload before that would abort the request.
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("row", { name: /Leads/ })).toContainText("Public (Read only)");
  await page.getByRole("button", { name: "Sharing Rules" }).click();
  await page.getByRole("button", { name: "New Rule" }).click();
  dialog = page.getByRole("dialog", { name: /New sharing rule/ });
  await dialog.getByRole("textbox", { name: "Rule name" }).fill("Reps to managers");
  await pick(page, dialog, /Records owned by/, "Sales Rep");
  await pick(page, dialog, /Share with/, "Manager");
  await dialog.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByRole("cell", { name: "Reps to managers", exact: true })).toBeVisible();

  // Field permissions: tabs per profile, radios, administrator is fixed.
  await page.goto(`${base}/field-permissions`);
  await expect(page.getByRole("link", { name: "Create and Edit Fields" })).toHaveAttribute(
    "href",
    `${base}/modules/Leads/fields`,
  );
  await pick(page, page.getByRole("main"), /Profile/, "Support");
  await expect(page.getByTestId("field-permissions")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Modules" })
    .getByRole("button", { name: "Contacts", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Contacts", level: 2 })).toBeVisible();
  await expect(page.getByTestId("field-permissions")).toBeVisible();

  // Invitation carries profile and role; the new member shows them.
  await page.goto(`${base}/users`);
  await page.getByRole("button", { name: "New User" }).click();
  dialog = page.getByRole("dialog", { name: "Invite member" });
  const email = `rep-${crypto.randomUUID()}@example.test`;
  await dialog.getByRole("textbox", { name: "Email" }).fill(email);
  await pick(page, dialog, /Profile/, "Support");
  await pick(page, dialog, /Access role/, "Sales Rep");
  await dialog.getByRole("button", { name: "Create invitation" }).click();
  const inviteUrl = (await dialog.getByText(/\/invite\//).innerText()).trim();
  await dialog.getByRole("button", { name: "Close" }).click();

  const repContext = await browser.newContext();
  const rep = await repContext.newPage();
  try {
    await rep.goto(inviteUrl);
    await rep.getByRole("link", { name: "Sign up" }).click();
    await rep.getByRole("textbox", { name: "Name" }).fill("Rita Rep");
    await rep.getByRole("textbox", { name: "Email" }).fill(email);
    await rep.getByLabel("Password").fill(PASSWORD);
    await rep.getByRole("button", { name: "Sign up" }).click();
    await expect(rep).toHaveURL(inviteUrl, { timeout: AUTH_NAVIGATION_TIMEOUT_MS });
    await rep.getByRole("button", { name: `Join ${org.name}` }).click();
    await expect(rep).toHaveURL(`/crm/${org.slug}`);
    // Without user management the settings sections are hidden and the pages are denied.
    await rep.goto(`${base}/profiles`);
    await expect(rep.getByText("Access denied")).toBeVisible();
    await expect(rep.getByRole("link", { name: "Profiles", exact: true })).toHaveCount(0);
    const language = await rep.request.put("/api/personal-settings/language", {
      headers: { Origin: new URL(rep.url()).origin },
      data: { language: "tr" },
    });
    expect(language.ok()).toBe(true);
    await rep.reload();
    await expect(
      rep.getByRole("alert").getByRole("heading", { name: "Erişim reddedildi" }),
    ).toBeVisible();
  } finally {
    await repContext.close();
  }

  await page.reload();
  const users = page.getByRole("list", { name: "Users" });
  await expect(users.getByRole("listitem").filter({ hasText: "Rita Rep" })).toContainText(
    "Sales Rep, Support",
  );
  await users.getByRole("button", { name: /Rita Rep/ }).click();
  const detail = page.getByRole("article", { name: "User details: Rita Rep" });
  await detail.getByRole("button", { name: "Edit user" }).click();
  await expect(detail.getByRole("button", { name: /Profile of Rita Rep/ })).toContainText(
    "Support",
  );
  await expect(detail.getByRole("button", { name: /Access role of Rita Rep/ })).toContainText(
    "Sales Rep",
  );
  // Change the member's access role through the detail panel.
  const saved = page.waitForResponse(
    (res) => res.url().includes("/member_access/") && res.request().method() === "PUT",
  );
  await pick(page, detail, /Access role of Rita Rep/, "Manager");
  await saved;
  await page.reload();
  await users.getByRole("button", { name: /Rita Rep/ }).click();
  await expect(users.getByRole("listitem").filter({ hasText: "Rita Rep" })).toContainText(
    "Manager, Support",
  );

  // Delete the in-use profile: replacement is required, then the member moves.
  await page.goto(`${base}/profiles`);
  await page.getByRole("link", { name: "Support", exact: true }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Delete profile" });
  await dialog.getByRole("button", { name: "Delete profile" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await pick(page, dialog, /Replacement profile/, "Standard");
  await dialog.getByRole("button", { name: "Delete profile" }).click();
  await expect(page).toHaveURL(`${base}/profiles`);
  await expect(page.getByRole("link", { name: "Support", exact: true })).toHaveCount(0);
  // The refused duplicate name and the missing replacement profile are expected 400s.
  ignoreFailedResponses(pageErrors, [400]);
});

test("settings frame matches the desktop geometry and keeps navigation available on phones", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await signUpNewUser(page, { name: "Example account" });
  const org = await createOrganization(page, "Settings workspace");
  const base = `/crm/${org.slug}/settings`;
  await page.goto(`${base}/profiles`);

  const nav = page.getByRole("navigation", { name: "Settings navigation" });
  const header = page.getByRole("banner");
  const footer = page.getByRole("contentinfo");
  const home = nav.getByRole("link", { name: "Setup Home" });
  const search = nav.getByRole("searchbox", { name: "Search" });
  const card = page.locator(".settings-card");
  const title = card.getByRole("heading", { name: "Profiles" });
  const active = nav.getByRole("link", { name: "Profiles", exact: true });
  await expect(active).toBeInViewport();
  await expect(active).toHaveCSS("background-color", "rgb(240, 244, 252)");
  await expect(active).toHaveCSS("font-weight", "400");
  await expect(nav).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(home).toHaveCSS("color", "rgb(84, 100, 242)");
  await expect(header.getByRole("link", { name: "Back to Setup" })).toHaveCount(0);
  const [panel, top, bottom, surface, heading, link, field, highlighted] = await Promise.all(
    [nav, header, footer, card, title, home, search, active].map((part) => part.boundingBox()),
  );
  if (!panel || !top || !bottom || !surface || !heading || !link || !field || !highlighted) {
    throw new Error("The settings frame must be visible.");
  }
  expect(panel).toEqual({ x: 0, y: 0, width: 240, height: bottom.y });
  expect(top.x).toBe(240);
  expect(surface).toEqual({
    x: 256,
    y: top.y + top.height + 18,
    width: 1485 - 256 - 16,
    height: bottom.y - 16 - (top.y + top.height + 18),
  });
  expect(heading.x - surface.x).toBe(30);
  expect(link.height).toBe(48);
  expect({ width: field.width, height: field.height }).toEqual({ width: 224, height: 32 });
  expect({ x: highlighted.x, width: highlighted.width, height: highlighted.height }).toEqual({
    x: 10,
    width: 220,
    height: 30,
  });
  await expect(card.getByRole("table").locator("thead")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );

  await page.goto(`${base}/groups`);
  const tabs = card.getByRole("navigation", { name: "Users and groups" });
  await expect(tabs).toHaveCSS("height", "42px");
  await expect(tabs.getByRole("link", { name: "Groups" })).toHaveCSS("border-bottom-width", "3px");

  await page.emulateMedia({ reducedMotion: "reduce" });
  const general = nav.getByRole("button", { name: "General" });
  await general.click();
  await expect(general).toHaveAttribute("aria-expanded", "false");
  await expect(nav.locator("[data-settings-nav-group='general'] .settings-nav-rows")).toHaveCSS(
    "transition-property",
    "none",
  );

  await page.locator("html").evaluate((html) => html.setAttribute("data-mode", "night"));
  await expect(card).toHaveCSS("background-color", "rgb(27, 32, 44)");
  await expect(nav).toHaveCSS("color", "rgb(228, 232, 242)");

  await page.setViewportSize({ width: 390, height: 812 });
  await expect(home).toBeVisible();
  await expect(search).toBeVisible();
  await expect(header).toHaveCSS("margin-left", "0px");
});
