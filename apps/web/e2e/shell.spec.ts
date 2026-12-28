import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expectNoA11yViolations } from "./support/a11y";
import { installApp, openApp } from "./support/apps";
import { signUpNewUser } from "./support/auth";
import { untilTakenOver } from "./support/hydration";
import { waitForOverlayMotion } from "./support/menu";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

// research/specs/app-shell.md, Visual layout: measured CSS viewport.
const viewport = { width: 1470, height: 835 };
test.use({ viewport });

const consoleWarnings = new WeakMap<Page, string[]>();

test.afterEach(async ({ page }) => {
  expect(consoleWarnings.get(page) ?? []).toEqual([]);
});

test.beforeEach(async ({ page }) => {
  const warnings: string[] = [];
  consoleWarnings.set(page, warnings);
  page.on("console", (message) => {
    // How soon a style sent ahead is used is a matter of the machine's speed, not of the page.
    if (message.type() === "warning" && !/was preloaded .* but not used/.test(message.text()))
      warnings.push(message.text());
  });
  await signUpNewUser(page);
  await createOrganization(page);
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  expect(warnings).toEqual([]);
});

test("Home, settings, user identity and sign out work inside the shell", async ({ page }) => {
  await expect(page.getByRole("complementary", { name: "Navigation rail" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Home", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page).toHaveTitle("Home | Arslanlı CRM");
  await expectNoA11yViolations(page);

  const slug = new URL(page.url()).pathname.split("/")[2] ?? "";
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(`/crm/${slug}/settings`);
  await expect(page.getByRole("banner").getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page).toHaveTitle("Settings | Arslanlı CRM");
  // Navigation rail is hidden on Setup screen
  await expect(page.locator("#navigation-rail")).toBeHidden();
  await expect(page.getByRole("banner").getByRole("link", { name: "Back to CRM" })).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("heading", { name: "Setup", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByRole("searchbox", { name: "Search Setup" }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { name: "General" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("heading", { name: "Channels" })).toBeVisible();
  await expectNoA11yViolations(page);

  await page.getByRole("button", { name: "User menu" }).click();
  await expect(page.getByText("Test User", { exact: true })).toBeVisible();
  await expect(page.getByText(/user-.*@example\.test/)).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page).toHaveTitle(/^Sign in/);
  await expectNoA11yViolations(page);
  await page.goto(`/crm/${slug}/settings`);
  await expect(page).toHaveURL(/\/sign-in\?next=/);
});

test("Turkish footer labels fit within the utility strip at 1485 by 812", async ({ page }) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  const language = await page.request.put("/api/personal-settings/language", {
    headers: { Origin: new URL(page.url()).origin },
    data: { language: "tr" },
  });
  expect(language.ok()).toBe(true);
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  const footer = page.getByRole("contentinfo");
  for (const label of ["İşaretlemelerim", "Sohbetler", "Kişiler", "Yardım"]) {
    const text = footer.getByRole("button", { name: label, exact: true }).getByText(label, {
      exact: true,
    });
    await expect(text).toBeVisible();
    expect(
      await text.evaluate((span) => {
        const range = document.createRange();
        range.selectNodeContents(span);
        const textBounds = range.getBoundingClientRect();
        const footerBounds = span.closest("footer")?.getBoundingClientRect();
        return Boolean(
          footerBounds &&
            textBounds.top >= footerBounds.top &&
            textBounds.bottom <= Math.min(footerBounds.bottom, window.innerHeight),
        );
      }),
    ).toBe(true);
  }
});

test("Solutions and Cases open as ungrouped rows with exactly one current row", async ({
  page,
}) => {
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  for (const name of ["Solutions", "Cases"]) {
    await nav.getByRole("link", { name, exact: true }).click();
    await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  }
});

test("the user menu changes between two organizations", async ({ page }) => {
  const firstSlug = new URL(page.url()).pathname.split("/")[2] ?? "";
  const second = await createOrganization(page);
  // pending-announcement workaround
  await page.reload();
  await page.getByRole("button", { name: "User menu" }).click();
  await page.getByRole("menuitem", { name: `Organization: ${second.name}` }).click();
  const row = (slug: string) =>
    page.getByRole("menuitemradio", { name: new RegExp(`Organization ID: ${slug}$`) });
  await expect(row(second.slug)).toHaveAttribute("aria-checked", "true");
  await expect(row(firstSlug)).toHaveAttribute("aria-checked", "false");
  await expectNoA11yViolations(page);
  await row(firstSlug).click();
  await expect(page).toHaveURL(`/crm/${firstSlug}`);
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expectNoA11yViolations(page);
});

test("an app opens a workspace of its own once an administrator installs it", async ({
  page,
  pageErrors,
}) => {
  const base = new URL(page.url()).pathname;
  const menu = page.getByRole("navigation", { name: "Main navigation" });
  const partners = `${base}/tab/PartnerCompanies/list`;
  expect((await page.goto(partners))?.status()).toBe(404);
  ignoreFailedResponses(pageErrors, [404]);
  await expect(menu.getByRole("link", { name: "Leads" })).toBeVisible();
  await expect(menu.getByRole("link", { name: /Partner/ })).toHaveCount(0);
  await page.getByRole("button", { name: "App menu: Arslanlı CRM" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "ABM",
    "VoC",
    "Incentives",
    "PRM",
    "Manage Apps",
  ]);
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await installApp(page, "PRM");
  await openApp(page, "PRM");
  await expect(page).toHaveURL(partners);
  await expect(menu.getByRole("link")).toHaveText([
    "Partner Companies",
    "Partner Contacts",
    "Deal Registrations",
    "Partner Commissions",
  ]);
  await expectNoA11yViolations(page);
  await openApp(page, "CRM");
  await expect(page).toHaveURL(base);
  await page.getByRole("button", { name: /^App menu:/ }).click();
  await page.getByRole("menuitem", { name: "Manage Apps" }).click();
  const apps = page.getByRole("dialog", { name: "Manage Apps" });
  await expect(apps.getByRole("row", { name: /^PRM Test User/ })).toBeVisible();
  await expectNoA11yViolations(page);
  await apps.getByRole("button", { name: "Remove PRM" }).click();
  await page
    .getByRole("alertdialog", { name: "Remove PRM" })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(apps.getByText("No App Available")).toBeVisible();
  expect((await page.goto(partners))?.status()).toBe(404);
  ignoreFailedResponses(pageErrors, [404]);
});

test("hiding and restoring the rail keeps an accessible focused control", async ({ page }) => {
  const rail = page.getByRole("complementary", { name: "Navigation rail", includeHidden: true });
  await page.getByRole("button", { name: "Hide Menu" }).click();
  await expect(page.getByRole("button", { name: "Show Menu" })).toBeFocused();
  // The icons stay; the teamspace opens beside them.
  await expect(rail).toHaveCSS("width", "64px");
  await rail.getByRole("button", { name: "CRM Teamspace" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Leads" })).toBeVisible();
  await page.keyboard.press("Escape");
  const show = page.getByRole("button", { name: "Show Menu" });
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expectNoA11yViolations(page);
  await show.focus();
  await page.keyboard.press("Enter");
  await expect(rail).toHaveCSS("width", "302px");
  await expect(page.getByRole("button", { name: "Hide Menu" })).toBeFocused();
  await expectNoA11yViolations(page);
});

test("a narrow viewport starts with a hidden rail and never overflows", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 835 });
  await page.reload();
  const rail = page.getByRole("complementary", { name: "Navigation rail", includeHidden: true });
  await expect(rail).toBeHidden();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Show Menu" }).click();
  await expect(rail).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide Menu" })).toBeFocused();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Hide Menu" }).click();
  await expect(rail).toBeHidden();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(400);
  await expectNoA11yViolations(page);
});

test("keyboard navigation starts with skip and operates both menus", async ({ page }) => {
  // The menus that set up a teamspace, a folder or a module are stops of their own.
  const setup = /^(Settings of|Add to folder|Actions of teamspace) /;
  const next = async () => {
    do await page.keyboard.press("Tab");
    while (
      setup.test(
        await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? ""),
      )
    );
  };
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await expect(skip).toHaveAttribute("data-focus-visible", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.reload();
  const appMenu = page.getByRole("button", { name: /^App menu:/ });
  await untilTakenOver(appMenu);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(appMenu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "CRM", exact: true })).toBeFocused();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Enter");
  await expect(appMenu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "CRM", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(appMenu).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Hide Menu" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Home", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Workqueue", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Reports", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Analytics", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "MCP", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("button", { name: "Teamspace: CRM Teamspace" })).toBeFocused();
  await next();
  await expect(page.getByRole("textbox", { name: "Search in the menu" })).toBeFocused();
  await next();
  await expect(page.getByRole("button", { name: "Sales", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Leads", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Settings of Leads" })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Contacts", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Accounts", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Deals", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Documents", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Campaigns", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("button", { name: "Activities", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Tasks", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Meetings", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Calls", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("button", { name: "Integrations", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Visits", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Price Books", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Products", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Quotes", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Invoices", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Sales Orders", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Solutions", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Social", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Forecasts", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Purchase Orders", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Vendors", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Cases", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "My Jobs", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Services", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Appointments", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("link", { name: "Projects", exact: true })).toBeFocused();
  await next();
  await expect(page.getByRole("separator", { name: "Resize navigation menu" })).toBeFocused();
  await next();
  await expect(page.getByRole("button", { name: "Search records" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Create Records" })).toBeFocused();
  const settings = page.getByRole("link", { name: "Settings", exact: true });
  for (let index = 0; index < 40; index++) {
    try {
      await expect(settings).toBeFocused({ timeout: 50 });
      break;
    } catch {
      await page.keyboard.press("Tab");
    }
  }
  await expect(settings).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await page.reload();
  const userMenu = page.getByRole("button", { name: "User menu" });
  await untilTakenOver(userMenu);
  for (let index = 0; index < 120; index++) {
    try {
      await expect(userMenu).toBeFocused({ timeout: 50 });
      break;
    } catch {
      await page.keyboard.press("Tab");
    }
  }
  await expect(userMenu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: /^Organization: / })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeFocused();
  await expectNoA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(userMenu).toBeFocused();
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: /^Organization: / })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("an unknown page keeps the shell and a non-member sees a generic 404", async ({
  page,
  browser,
  pageErrors,
}) => {
  const slug = new URL(page.url()).pathname.split("/")[2] ?? "";
  // The route is decided before anything streams, so the status is a real 404.
  const missing = await page.goto(`/crm/${slug}/missing-page`);
  expect(missing?.status()).toBe(404);
  // The browser logs that status itself; nothing else may be logged.
  ignoreFailedResponses(pageErrors, [404]);
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", "noindex");
  await expect(
    page.getByRole("banner").getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await expectNoA11yViolations(page);

  const context = await browser.newContext();
  const other = await context.newPage();
  try {
    await signUpNewUser(other);
    await other.goto(`/crm/${slug}/settings`);
    await expect(other.getByRole("heading", { name: "404 - Not Found" })).toBeVisible();
    await expect(other.getByRole("button", { name: /^App menu:/ })).toHaveCount(0);
    await expectNoA11yViolations(other);
  } finally {
    await context.close();
  }
});

async function expectBox(locator: Locator, expected: Record<string, number>) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected a visible element box.");
  for (const [key, value] of Object.entries(expected)) {
    expect(
      Math.abs(((box as unknown as Record<string, number>)[key] ?? Number.NaN) - value),
      `${await locator.toString()} ${key}: ${JSON.stringify(box)}; expected ${value}`,
    ).toBeLessThanOrEqual(1);
  }
}

async function expectType(page: Page, locator: Locator, size: string, weight: string) {
  // CTO typography mapping: read computed token values, including rem conversion.
  const expected = await page.evaluate(
    ({ size, weight }) => {
      const probe = document.createElement("span");
      probe.style.fontSize = `var(${size})`;
      probe.style.fontWeight = `var(${weight})`;
      document.body.append(probe);
      const style = getComputedStyle(probe);
      const result = { size: style.fontSize, weight: style.fontWeight };
      probe.remove();
      return result;
    },
    { size, weight },
  );
  await expect(locator).toHaveCSS("font-size", expected.size);
  await expect(locator).toHaveCSS("font-weight", expected.weight);
}

test("Home icon accent and product selector caret match app-shell pinned-link and selector notes", async ({
  page,
}) => {
  const home = page.getByRole("link", { name: "Home", exact: true });
  const homeIcon = home.locator("svg");
  // app-shell.md › Rail/pinned link: Home icon solid `#5A78FF` in selected and unselected states.
  await expect(homeIcon).toHaveCSS("color", "rgb(90, 120, 255)");

  await page.getByRole("link", { name: "Calendar", exact: true }).click();
  const unselectedHome = page.getByRole("link", { name: "Home", exact: true });
  await expect(unselectedHome).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(unselectedHome.locator("svg")).toHaveCSS("color", "rgb(90, 120, 255)");

  // The app menu belongs to the full Home rail, not the compact calendar rail.
  await unselectedHome.click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  const selector = page.getByRole("button", { name: /^App menu:/ });
  const caret = selector.locator("svg").last();
  const caretBox = await caret.boundingBox();
  if (!caretBox) throw new Error("Expected product selector caret.");
  expect(caretBox.width).toBeGreaterThanOrEqual(9);
  expect(caretBox.width).toBeLessThanOrEqual(11);
  const fill = await caret.evaluate((node) => getComputedStyle(node).fill);
  expect(fill).not.toBe("none");

  // app-shell.md › Rail/product selector: caret ink 10 wide × 5 high (not only the SVG viewport).
  const ink = await caret.evaluate((svg) => {
    const path = svg.querySelector("path");
    if (!path || !(svg instanceof SVGSVGElement)) return null;
    const bbox = path.getBBox();
    const viewBox = svg.viewBox.baseVal;
    const layout = svg.getBoundingClientRect();
    if (viewBox.width === 0 || viewBox.height === 0) return null;
    return {
      width: (bbox.width / viewBox.width) * layout.width,
      height: (bbox.height / viewBox.height) * layout.height,
    };
  });
  if (!ink) throw new Error("Expected product selector caret path ink.");
  expect(ink.width).toBeGreaterThanOrEqual(9);
  expect(ink.width).toBeLessThanOrEqual(11);
  expect(ink.height).toBeGreaterThanOrEqual(4.5);
  expect(ink.height).toBeLessThanOrEqual(6.5);
});

test("the measured Home layout matches every rendered Module 1 shell region", async ({
  page,
}, testInfo) => {
  const rail = page.getByRole("complementary", { name: "Navigation rail" });
  const bar = page.getByRole("banner");
  const main = page.getByRole("main");
  const home = page.getByRole("link", { name: "Home", exact: true });
  const title = bar.getByRole("heading", { name: "Home" });
  const selector = page.getByRole("button", { name: /^App menu:/ });
  const hide = page.getByRole("button", { name: "Hide Menu" });
  const settings = page.getByRole("link", { name: "Settings", exact: true });
  const avatar = page.getByRole("button", { name: "User menu" });

  // Visual layout: Navigation rail, Top bar, Main content and Main/strip boundary.
  await expectBox(rail, { x: 0, y: 0, width: 302, height: 807 });
  await expectBox(bar, { x: 302, y: 0, width: 1168, height: 50 });
  await expectBox(main, { x: 302, y: 50, width: 1168, height: 757 });
  await expect(rail).toHaveCSS("background-color", "rgb(34, 52, 88)");
  await expect(rail).toHaveCSS("border-right-width", "0px");
  await expect(bar).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(bar).toHaveCSS("border-bottom-width", "1px");
  await expect(bar).toHaveCSS("border-bottom-color", "rgb(220, 219, 238)");
  await expect(bar).toHaveCSS("box-shadow", "none");
  await expect(main).toHaveCSS("background-color", "rgb(255, 255, 255)");

  // Rail/pinned rows, Rail/pinned link and Rail/active row (real Home entry).
  await expectBox(home, { x: 10, y: 55, width: 282, height: 30 });
  await expect(home).toHaveCSS("background-color", "rgb(49, 68, 111)");
  await expect(home).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(home).toHaveCSS("border-radius", "6px");
  await expect(home).toHaveCSS("column-gap", "12px");
  await expectBox(home.locator("svg"), { x: 20, width: 16, height: 16 });
  await expectBox(home.locator("span").last(), { x: 48 });
  await expectType(page, home, "--text-md", "--font-weight-semibold");

  // Rail/product selector and Hide Menu. Its name has content-driven width.
  await expectBox(selector, { x: 15, y: 11, height: 30 });
  await expectBox(selector.locator("span").first(), { x: 15, width: 30, height: 30 });
  await expectBox(selector.locator("span").last(), { x: 53 });
  await expect(selector).toHaveCSS("color", "rgb(194, 203, 222)");
  await expectType(page, selector, "--text-base", "--font-weight-semibold");
  await expectBox(hide.locator("svg"), { x: 268, y: 17, width: 18, height: 18 });
  await expect(hide).toHaveCSS("color", "rgb(194, 203, 222)");

  // Top bar/page title and right controls: Settings precedes 30px round avatar.
  await expectBox(title, { x: 318 });
  await expect(title).toHaveCSS("color", "rgb(49, 57, 73)");
  await expectType(page, title, "--text-xl", "--font-weight-semibold");
  await expectBox(settings.locator("svg"), { width: 18, height: 18 });
  await expect(settings).toHaveCSS("color", "rgb(97, 110, 136)");
  await expectBox(avatar, { width: 30, height: 30 });
  await expect(avatar).toHaveCSS("background-color", "rgb(219, 223, 232)");
  await expect(avatar).toHaveCSS("border-radius", "9999px");
  const settingsBox = await settings.boundingBox();
  const avatarBox = await avatar.boundingBox();
  if (!settingsBox || !avatarBox) throw new Error("Expected both top bar controls.");
  expect(avatarBox.x + avatarBox.width / 2 - (settingsBox.x + settingsBox.width / 2)).toBe(34);
  await expectNoA11yViolations(page);

  // Review evidence only; no screenshot comparison or snapshot assertion.
  const evidenceDir = process.env.SHELL_EVIDENCE_DIR;
  if (evidenceDir) {
    await mkdir(evidenceDir, { recursive: true });
    const report = await page.evaluate(() => {
      const selectors = {
        rail: "aside",
        bar: "header",
        main: "main",
        home: 'nav[aria-label="Main navigation"] a',
        title: "header h1",
        selector: 'button[aria-label^="App menu:"]',
        hide: 'button[aria-label="Hide Menu"]',
        settings: 'a[aria-label="Settings"]',
        avatar: 'button[aria-label="User menu"]',
      };
      return Object.fromEntries(
        Object.entries(selectors).map(([name, selector]) => {
          const node = document.querySelector(selector);
          if (!node) throw new Error(`Missing measured element: ${selector}`);
          const style = getComputedStyle(node);
          return [
            name,
            {
              box: node.getBoundingClientRect().toJSON(),
              background: style.backgroundColor,
              color: style.color,
              fontSize: style.fontSize,
              fontWeight: style.fontWeight,
              radius: style.borderRadius,
              gap: style.columnGap,
            },
          ];
        }),
      );
    });
    await writeFile(join(evidenceDir, "shell-measurements.json"), JSON.stringify(report, null, 2));
    await page.screenshot({ path: join(evidenceDir, "shell-home.png") });
    await selector.click();
    await page.screenshot({ path: join(evidenceDir, "shell-organizations.png") });
    await testInfo.attach("Home shell measurements", {
      body: JSON.stringify(report),
      contentType: "application/json",
    });
  }
});

test("the rail edge resizes the canvas live and the saved width is applied before hydration", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  const rail = page.locator("#navigation-rail");
  const handle = page.getByRole("separator", { name: "Resize navigation menu" });
  await expectBox(handle, { x: 298, y: 0, width: 8, height: 784 });
  await expect(handle).toHaveCSS("cursor", "col-resize");
  await page.mouse.move(302, 200);
  await page.mouse.down();
  await page.mouse.move(313, 200);
  await expectBox(page.getByRole("main"), { x: 313 });
  await page.mouse.move(350, 200);
  await expect(rail).toHaveCSS("width", "320px");
  await page.mouse.up();
  await handle.press("ArrowLeft");
  await expect(rail).toHaveCSS("width", "319px");
  await page.reload();
  await expect(rail).toHaveCSS("width", "319px");
  expect(
    await rail.evaluate((element) => element.style.getPropertyValue("--shell-rail-initial-width")),
  ).toBe("319px");
  await page.getByRole("button", { name: "Hide Menu" }).click();
  await expect(rail).toHaveCSS("width", "64px");
  await page.getByRole("button", { name: "Show Menu" }).click();
  await expect(rail).toHaveCSS("width", "319px");
});

test("the desktop utility cells, reminder window and side panel use the measured geometry", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(
    (url) =>
      url.pathname.endsWith("/notifications") &&
      url.searchParams.get("kind") === "activity_reminder",
    (route) =>
      route.fulfill({
        json: {
          items: [
            {
              id: "test-reminder",
              kind: "activity_reminder",
              actor: null,
              seenAt: null,
              readAt: null,
              createdAt: "2026-12-25T08:00:00.000Z",
              subject: {
                title: "Follow up on the offer",
                recordModule: "Tasks",
                startsAt: "2026-12-25",
              },
            },
          ],
          nextCursor: null,
        },
      }),
  );
  await page.reload();
  const footer = page.getByRole("contentinfo");
  for (const name of ["My Pins", "Chats", "Contacts"]) {
    await expect(footer.getByRole("button", { name, exact: true })).toHaveCSS("width", "95px");
  }
  await expect(footer.getByRole("button", { name: "Help" })).toHaveCSS("width", "48px");
  const toggle = footer.getByRole("button", { name: "Activity Reminders" });
  await expectBox(toggle.locator("svg"), { width: 18, height: 18 });
  const reminders = page.getByRole("region", { name: "Reminders", exact: true });
  await expect(reminders).toBeVisible();
  await expectBox(reminders, { x: 1140, y: 376, width: 345, height: 408 });
  await expectBox(reminders.locator("header"), { height: 46 });
  await expectNoA11yViolations(page);
  await reminders.getByRole("button", { name: "Minimise" }).click();
  await expect(reminders).toBeHidden();
  await expect(toggle).toBeFocused();
  await page.reload();
  await expect(toggle).toHaveAccessibleDescription("1 due reminder");
  await expect(reminders).toBeHidden();
  await toggle.click();
  await expect(reminders).toBeVisible();
  await footer.getByRole("button", { name: "Recent items" }).click();
  const recent = page.getByRole("dialog", { name: "Recent items" });
  await expect(recent.locator("..")).toHaveCSS("width", "300px");
  await page.keyboard.press("Escape");
  await expect(reminders).toBeHidden();
  await footer.getByRole("button", { name: "Accessibility" }).click();
  const accessibility = page.getByTestId("accessibility-dialog");
  await waitForOverlayMotion(accessibility.locator(".."));
  await expectBox(accessibility.locator(".."), { x: 1085, y: 376, width: 400, height: 408 });
  await page.keyboard.press("Escape");

  const avatar = page.getByRole("button", { name: "User menu" });
  await avatar.click();
  const profile = page.getByRole("dialog", { name: "User menu" });
  await waitForOverlayMotion(profile.locator(".."));
  await expectBox(profile, { x: 1084, y: 0, width: 401, height: 812 });
  await expect(profile.locator("..")).toHaveCSS("transform", "none");
  const close = profile.getByRole("button", { name: "Close" });
  await expectBox(close, { x: 1050, width: 30, height: 30 });
  await close.click();
  await expect(avatar).toBeFocused();
});
