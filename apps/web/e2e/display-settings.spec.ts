import type { Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { signIn, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

/** Waits until a change has been stored. */
const stored = (page: Page) =>
  page.waitForResponse(
    (answer) =>
      answer.url().endsWith("/api/personal-settings/display") &&
      answer.request().method() === "PUT" &&
      answer.ok(),
  );

/** What the page looks like before any script of it has run. */
async function firstPaint(page: Page, path: string): Promise<Record<string, string>> {
  const html = await (await page.request.get(path)).text();
  return Object.fromEntries(
    [...(/<html[^>]*>/.exec(html)?.[0] ?? "").matchAll(/(data-[a-z-]+)="([^"]*)"/g)].map(
      ([, name = "", value = ""]) => [name, value],
    ),
  );
}

test("the look follows the person: first paint, other tabs, other devices, not outsiders", async ({
  page,
  browser,
}) => {
  const person = await signUpNewUser(page);
  const org = await createOrganization(page);
  const home = `/crm/${org.slug}`;
  const day = await ground(page);
  expect(await firstPaint(page, home)).toEqual({});

  const second = await page.context().newPage();
  await second.goto(`${home}/settings/personal-settings`);

  await page.getByRole("button", { name: "User menu" }).click();
  const saved = stored(page);
  await page.getByRole("menuitemradio", { name: "Night" }).click();
  await page.getByRole("menuitemradio", { name: "Teal" }).click();
  // The menu stays open, so the next choice needs no second visit.
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await expectNoA11yViolations(page);
  expect(await ground(page)).not.toBe(day);
  await expect(second.locator("html")).toHaveAttribute("data-mode", "night");
  await saved;

  expect(await firstPaint(page, home)).toEqual({
    "data-mode": "night",
    "data-theme-color": "teal",
  });
  await page.reload();
  expect(await ground(page)).not.toBe(day);

  // Paper stays white.
  await page.emulateMedia({ media: "print" });
  expect(await ground(page)).toBe(day);
  await page.emulateMedia({ media: "screen" });

  const device = await browser.newContext();
  const other = await device.newPage();
  await signIn(other, person);
  await expect(other.locator("html")).toHaveAttribute("data-mode", "night");
  // A page for outsiders keeps its own look, even for who is signed in.
  expect(await firstPaint(other, "/f/unknown")).toEqual({});
  await device.clearCookies();
  expect(await firstPaint(other, "/sign-in")).toEqual({});
  await device.close();
});

test("a theme colour works by day, with a light menu", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/tab/Leads/list`);
  const help = page.getByRole("button", { name: "Help" });
  const helpGradient =
    "linear-gradient(rgba(0, 0, 0, 0.09), rgba(0, 0, 0, 0.09)), linear-gradient(135deg, rgb(138, 107, 224), rgb(106, 91, 232))";
  await expect(help).toHaveCSS("background-image", helpGradient);
  const create = page.getByRole("link", { name: "Create Lead", exact: true });
  const before = await create.evaluate((one) => getComputedStyle(one).backgroundImage);
  await page.getByRole("button", { name: "User menu" }).click();
  await page.getByRole("menuitemradio", { name: "Green" }).click();
  await page.getByRole("menuitemradio", { name: "Lite" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-theme-color", "green");
  await expect(page.locator("#navigation-rail")).toHaveCSS(
    "background-color",
    "rgb(244, 246, 251)",
  );
  await expect(help).toHaveCSS("background-image", helpGradient);
  const after = await create.evaluate((one) => getComputedStyle(one).backgroundImage);
  expect(after).toContain("gradient");
  expect(after).not.toBe(before);
  await expectNoA11yViolations(page);
});

test("automatic mode follows the device", async ({ page }) => {
  await signUpNewUser(page);
  await createOrganization(page);
  await page.emulateMedia({ colorScheme: "light" });
  const day = await ground(page);
  await page.getByRole("button", { name: "User menu" }).click();
  await page.getByRole("menuitemradio", { name: "Auto" }).click();
  expect(await ground(page)).toBe(day);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await ground(page)).not.toBe(day);
});

test("texts and controls are readable at night on every kind of page", async ({ page }) => {
  test.slow();
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const lead = await createRecord(page, org.slug, "Leads", { Last_Name: "Night", Company: "Owl" });
  await page.request.put("/api/personal-settings/display", {
    headers: { Origin: new URL(page.url()).origin },
    data: { mode: "night" },
  });
  for (const path of [
    "",
    "/tab/Leads/list",
    `/tab/Leads/${lead}`,
    `/tab/Leads/${lead}/edit`,
    "/tab/Quotes/create",
    "/tab/Reports",
    "/tab/Dashboards",
    "/calendar",
    "/settings",
    "/settings/accessibility",
    "/settings/workflow-rules",
    "/settings/templates",
  ]) {
    await page.goto(`/crm/${org.slug}${path}`);
    await expect(page.locator("html")).toHaveAttribute("data-mode", "night");
    await page.waitForLoadState("networkidle");
    await test.step(path || "home", () => expectNoA11yViolations(page));
  }
});

test("accessibility settings change forms, the keyboard and the screen", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/accessibility`);
  // The sample error shows the measured ink of error messages (ADR 0003 §8).
  await expectNoA11yViolations(page, { exclude: [".record-form-validation-error"] });
  const last = page.waitForRequest(
    (request) => request.method() === "PUT" && Boolean(request.postData()?.includes("shortcuts")),
  );
  await page.locator('[data-accessibility-setting="textSize"]').getByRole("slider").fill("2");
  await page.locator('[data-accessibility-setting="mandatoryMark"]').getByRole("button").click();
  await page.getByRole("option", { name: "Asterisk" }).click();
  for (const name of ["formModes", "landmarks", "shortcuts"]) {
    if (name === "shortcuts") await page.getByRole("tab", { name: "Motor" }).click();
    await page
      .locator(`[data-accessibility-setting="${name}"]`)
      .locator("[data-switch-track]")
      .click();
  }
  await expect(page.locator("[data-landmark]").first()).toBeAttached();
  await expect(page.getByText("Main part", { exact: true }).first()).toBeAttached();
  await (await last).response();

  await page.goto(`/crm/${org.slug}/tab/Leads/create`);
  const name = page.getByRole("textbox", { name: "Last Name" });
  await expect(name).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
    "18px",
  );
  const phone = page.getByRole("textbox", { name: "Phone", exact: true });
  await expect(phone).toBeVisible();
  await page.getByText("Show mandatory fields only").click();
  await expect(phone).toBeHidden();
  await expect(name).toBeVisible();

  // Enter in a field saves the form.
  await name.fill("Keyboard");
  await page.getByRole("textbox", { name: "Company" }).fill("Keys");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Keyboard/ }).first()).toBeVisible();

  await page.locator("body").press("z");
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("body").press("z");
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/\/tab\/Tasks\/list/);
});

test("notes and commands are readable at night, and their keys live beside the shortcuts", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.put("/api/personal-settings/display", {
    headers,
    data: { mode: "night", textSize: "largest", shortcuts: true },
  });
  // White is not offered any more; a note that has it keeps it.
  const old = await page.request.post("/crm/v2.2/sticky_notes", {
    headers: { ...headers, "X-CRM-ORG": org.slug },
    data: { color: "white", x: 700, y: 80, width: 300, height: 240 },
  });
  expect(old.ok()).toBe(true);
  await page.goto(`/crm/${org.slug}/tab/Leads/list`);

  // Keys of the pages first, keys of the command window after them.
  // A key pressed before the page listens is lost, so the two are pressed until they work.
  await expect(async () => {
    await page.locator("body").press("z");
    await page.keyboard.press("t");
    await expect(page).toHaveURL(/\/tab\/Tasks\/list/, { timeout: 2_000 });
  }).toPass();
  await page.locator("body").press("c");
  await page.keyboard.press("c");
  const commands = page.getByRole("dialog", { name: "Commands" });
  await expect(commands).toBeVisible();
  await expectNoA11yViolations(page, { include: ["[data-testid=command-window]"] });
  await page.keyboard.press("Escape");
  await expect(commands).toBeHidden();

  await page.getByRole("button", { name: "Sticky Notes" }).click();
  const layer = page.getByTestId("sticky-notes");
  await expect(layer.locator("[data-color=white]")).toBeVisible();
  await page.getByRole("button", { name: "Create New Sticky Note" }).click();
  await expect(page.locator("[role=textbox]:focus")).toHaveAccessibleName("Text of the note");
  // While a note is written, letters are only letters.
  await page.keyboard.type("cc zt");
  await expect(commands).toBeHidden();
  const note = page.getByRole("group", { name: "Sticky note: cc zt" });
  for (const color of ["Pink", "Green", "Blue", "Yellow"]) {
    await note.getByRole("button", { name: "Background Color", exact: true }).click();
    await page.getByRole("button", { name: color, exact: true }).click();
    await expect(note).toHaveAttribute("data-color", color.toLowerCase());
    await expectNoA11yViolations(page, { include: ["[data-testid=sticky-notes]"] });
  }
});

test("the largest letters leave buttons whole and the name of a record readable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const lead = await createRecord(page, org.slug, "Leads", {
    Last_Name: "Longfellowship",
    Company: "Owl",
  });
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.put("/api/personal-settings/display", {
    headers,
    data: { textSize: "largest" },
  });
  // Turkish words are the longer ones.
  await page.request.put("/api/personal-settings/language", { headers, data: { language: "tr" } });
  await page.goto(`/crm/${org.slug}/tab/Leads/create`);
  const cancel = page.getByRole("button", { name: "İptal", exact: true });
  await expect(cancel).toBeVisible();
  const whole = await cancel.evaluate((one) => {
    const box = one.getBoundingClientRect();
    const at = (y: number) => one.contains(document.elementFromPoint(box.x + box.width / 2, y));
    return at(box.top + 3) && at(box.bottom - 3);
  });
  expect(whole).toBe(true);
  await page.goto(`/crm/${org.slug}/tab/Leads/${lead}`);
  const name = page.getByRole("heading", { name: /Longfellowship/ }).first();
  await expect(name).toBeVisible();
  expect(await name.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
});
