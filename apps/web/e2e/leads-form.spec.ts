import { join } from "node:path";
import type { Page } from "@playwright/test";
import { FORM_SAVE_GENERIC_ERROR_MESSAGE } from "../src/components/records/form/form-save-error";
import { operationPath, operations } from "../src/lib/api/wire/operations";
import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { moduleCreatePath, moduleListDefaultPath } from "./support/crm-paths";
import {
  expectWithin1,
  inlineContentWidth,
  textSolidInkBand,
  waitForMotion,
} from "./support/geometry";
import { resizeNavigationRailToMaximum } from "./support/navigation-rail";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";
import { expectType, tokenValue } from "./support/typography";

function px(value: string) {
  return Number.parseFloat(value);
}

async function tokenColor(page: Page, token: string) {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, token);
}

async function sampleBackdropFromOverlayToken(page: Page) {
  return page.evaluate(() => {
    const overlay = getComputedStyle(document.documentElement)
      .getPropertyValue("--color-overlay")
      .trim();
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Expected canvas context.");
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = overlay;
    context.globalAlpha = 0.5;
    context.fillRect(0, 0, 1, 1);
    const pixels = context.getImageData(0, 0, 1, 1).data;
    return {
      red: pixels[0] ?? 0,
      green: pixels[1] ?? 0,
      blue: pixels[2] ?? 0,
      alpha: pixels[3] ?? 0,
    };
  });
}

async function sampleComputedBackground(page: Page, css: string) {
  return page.evaluate((background) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = background;
    document.body.append(probe);
    const value = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Expected canvas context.");
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const pixels = context.getImageData(0, 0, 1, 1).data;
    return {
      red: pixels[0] ?? 0,
      green: pixels[1] ?? 0,
      blue: pixels[2] ?? 0,
      alpha: pixels[3] ?? 0,
    };
  }, css);
}

function expectRgbaClose(
  actual: { red: number; green: number; blue: number; alpha: number },
  expected: { red: number; green: number; blue: number; alpha: number },
) {
  for (const channel of ["red", "green", "blue", "alpha"] as const) {
    expect(Math.abs(actual[channel] - expected[channel])).toBeLessThanOrEqual(2);
  }
}

async function expectLinearGradientUsesColors(
  page: Page,
  locator: import("@playwright/test").Locator,
  startToken: string,
  endToken: string,
) {
  const startColor = await tokenColor(page, startToken);
  const endColor = await tokenColor(page, endToken);
  const backgroundImage = await locator.evaluate(
    (element) => getComputedStyle(element).backgroundImage,
  );
  expect(backgroundImage).toContain("linear-gradient");
  expect(backgroundImage).toContain(startColor);
  expect(backgroundImage).toContain(endColor);
}

async function tokenLength(page: Page, token: string) {
  return page.evaluate((name) => {
    const probe = document.createElement("div");
    probe.style.width = `var(${name})`;
    document.body.append(probe);
    const value = getComputedStyle(probe).width;
    probe.remove();
    return value;
  }, token);
}

async function openCreate(page: Page) {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const list = moduleListDefaultPath(org.slug, "Leads");
  await page.goto(`${list}?page=2&per_page=10`);
  await page.getByRole("link", { name: "Create Lead", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  return { org, list };
}

async function fillRequired(page: Page, suffix = "One") {
  await page.getByRole("textbox", { name: "Company", exact: true }).fill(`Form Company ${suffix}`);
  await page.getByRole("textbox", { name: "Last Name", exact: true }).fill(`Form Lead ${suffix}`);
}

async function assertLeadFormVisualLayout(page: Page, orgSlug: string, screenshotPrefix: string) {
  await page.setViewportSize({ width: 1485, height: 812 });
  await resizeNavigationRailToMaximum(page);
  const strip = page.locator("[data-record-form-strip]");
  const stripBox = await strip.boundingBox();
  if (!stripBox) throw new Error("Missing strip");
  expectWithin1(stripBox.x, 332);
  expectWithin1(stripBox.y, 50);
  expectWithin1(stripBox.height, 57);
  const card = await page.locator("[data-record-form-card]").boundingBox();
  if (!card) throw new Error("Missing card");
  expectWithin1(card.x, 332);
  expectWithin1(card.y, 107);
  expectWithin1(1485 - card.x - card.width, 12);
  const scriptTab = page.getByRole("button", { name: "Client Script" });
  const scriptTabBox = await scriptTab.boundingBox();
  if (!scriptTabBox) throw new Error("Missing Client Script tab");
  expectWithin1(scriptTabBox.x + scriptTabBox.width / 2, card.x + card.width);
  await expect(scriptTab).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(scriptTab).toHaveCSS("background-color", "rgb(40, 44, 51)");
  await expect(strip).toHaveCSS("background-color", "rgb(238, 241, 249)");
  await expectType(
    page,
    page.locator("[data-record-form-title]"),
    "--text-2xl",
    "--font-weight-bold",
  );
  const left = await page.locator("[data-form-field=Owner] .record-choice-shell").boundingBox();
  const right = await page.locator("[data-form-field=Company] .record-input-frame").boundingBox();
  if (!left || !right) throw new Error("Missing input");
  expectWithin1(left.x, 553);
  expectWithin1(left.y, 312);
  expectWithin1(left.width, 332);
  expectWithin1(left.height, 34);
  expectWithin1(right.x, 1129);
  expectWithin1(right.width, 332);
  expectWithin1(right.y, 312);
  const name = await page.locator("[data-form-field=Last_Name] .record-input-frame").boundingBox();
  if (!name) throw new Error("Missing name input");
  expectWithin1(name.y - right.y, 54);
  const label = await page
    .locator(".record-form-row__label")
    .filter({ hasText: /^Company$/ })
    .boundingBox();
  if (!label) throw new Error("Missing label");
  expectWithin1(label.x + label.width, 1092);
  const actions = page.locator("[data-record-form-actions] > button");
  await expect(actions).toHaveCount(3);
  let actionRight = 1465;
  for (const button of (await actions.all()).reverse()) {
    const box = await button.boundingBox();
    if (!box) throw new Error("Missing action");
    expectWithin1(box.x + box.width, actionRight);
    expectWithin1(box.width, (await inlineContentWidth(button)) + 28);
    actionRight = box.x - 8;
    expectWithin1(box.y, 62);
    expectWithin1(box.height, 32);
  }
  const portrait = await page.getByRole("img", { name: "Lead Image", exact: true }).boundingBox();
  if (!portrait) throw new Error("Missing portrait");
  expectWithin1(portrait.x, 344);
  expectWithin1(portrait.y, 170);
  expectWithin1(portrait.width, 48);
  const picker = await page.getByRole("button", { name: "Open owner picker" }).boundingBox();
  if (!picker) throw new Error("Missing picker");
  expectWithin1(picker.x, 852);
  expectWithin1(picker.width, 32);
  const ownerFrame = page.locator("[data-form-field=Owner] .record-choice-shell");
  await page.getByRole("button", { name: "Open owner picker" }).focus();
  await expect(ownerFrame).toHaveCSS(
    "border-color",
    await tokenValue(page, "color", "--color-focus-ring"),
  );
  await expect(page.locator("[data-form-field=Company] .record-input-frame")).toHaveCSS(
    "box-shadow",
    "rgb(255, 93, 90) 3px 0px 0px 0px inset",
  );
  const revenue = page.locator("[data-form-field=Annual_Revenue]");
  const information = revenue.getByRole("img", { name: "Currency information" });
  const informationBox = await information.boundingBox();
  const iconBox = await information.locator("svg").boundingBox();
  if (!informationBox || !iconBox) throw new Error("Missing currency information icon");
  expectWithin1(informationBox.x, 852);
  expectWithin1(informationBox.width, 32);
  expectWithin1(informationBox.height, 32);
  expectWithin1(iconBox.width, 16);
  expectWithin1(iconBox.height, 16);
  await expect(information).toHaveCSS("background-color", "rgb(240, 244, 255)");
  await expect(information).toHaveCSS("color", "rgb(49, 57, 73)");
  const currencyResponse = await page.request.get(operationPath(operations.currencies), {
    headers: { "X-CRM-ORG": orgSlug },
  });
  expect(currencyResponse.status()).toBe(200);
  const currencies = (await currencyResponse.json()).currencies as [{ symbol: string }];
  const prefix = revenue.locator(".record-currency-prefix > span").first();
  const divider = revenue.locator(".record-currency-divider");
  await expect(prefix).toHaveText(currencies[0].symbol);
  await expect(prefix).toHaveCSS("color", await tokenValue(page, "color", "--color-text-muted"));
  const input = await revenue.locator(".record-input-frame").boundingBox();
  const prefixBox = await prefix.boundingBox();
  const dividerBox = await divider.boundingBox();
  if (!input || !prefixBox || !dividerBox) throw new Error("Missing currency prefix");
  expectWithin1(prefixBox.x - input.x, 11.5);
  expectWithin1(dividerBox.x - (prefixBox.x + prefixBox.width), 9.5);
  expectWithin1(dividerBox.width, 1);
  await expect(divider).toHaveCSS(
    "background-color",
    await tokenValue(page, "background-color", "--color-control-border"),
  );
  expectWithin1(dividerBox.height, 20);
  expectWithin1(dividerBox.y - input.y, 7);
  expectWithin1(input.y + input.height - dividerBox.y - dividerBox.height, 7);
  await expect(revenue.getByRole("button")).toHaveCount(0);
  const address = await page.locator("[data-record-form-field-group]").boundingBox();
  const country = await page
    .locator("[data-form-field=Country] .record-choice-trigger")
    .boundingBox();
  if (!address || !country) throw new Error("Missing address");
  expectWithin1(address.x, 344);
  expectWithin1(address.width, 529);
  expectWithin1(address.height, 467);
  expectWithin1(country.x, 554);
  expectWithin1(country.width, 303);
  expectWithin1(country.y - address.y, 31);
  const building = await page
    .locator("[data-form-field=Flat_House_No_Building_Apartment_Name] .record-input-frame")
    .boundingBox();
  const street = await page.locator("[data-form-field=Street] .record-input-frame").boundingBox();
  const coordinates = await page.locator(".record-form-coordinates").boundingBox();
  if (!building || !street || !coordinates) throw new Error("Missing address row");
  expectWithin1(street.y - building.y, 80);
  expectWithin1(address.y + address.height - coordinates.y - coordinates.height, 52.5);
  const description = await page
    .getByRole("textbox", { name: "Description", exact: true })
    .boundingBox();
  if (!description) throw new Error("Missing description");
  expectWithin1(description.x, 553);
  expectWithin1(description.width, 639);
  expectWithin1(description.height, 34);
  expectWithin1(description.y - address.y - address.height, 111);
  await expectNoA11yViolations(page, {
    exclude: [
      "#record-form-Salutation-value.record-prefix-empty",
      ".record-form-clear-address > span",
    ],
  });
  const output = process.env.PAPERCLIP_RUN_SCRATCH_DIR;
  if (output) {
    await page.screenshot({ path: join(output, `${screenshotPrefix}.png`) });
    await page.locator("[data-record-form-field-group]").scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(output, `${screenshotPrefix}-address.png`) });
  }
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 835 });
});

test("plain and searchable picklists scroll within the panel and save the clicked rows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await openCreate(page);
  await fillRequired(page);

  const panel = page.locator(".record-choice-panel");
  const list = panel.getByRole("listbox");
  const pageScroll = () =>
    page.evaluate(() => [window.scrollY, document.documentElement.scrollTop]);
  const listFits = () =>
    list.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const panelBounds = element.closest(".record-choice-panel")?.getBoundingClientRect();
      return !!panelBounds && bounds.top >= panelBounds.top && bounds.bottom <= panelBounds.bottom;
    });
  const rowFits = (label: string) =>
    list.getByRole("option", { name: label, exact: true }).evaluate((element) => {
      const row = element.getBoundingClientRect();
      const bounds = element.closest("[role=listbox]")?.getBoundingClientRect();
      return !!bounds && row.top >= bounds.top && row.bottom <= bounds.bottom;
    });

  for (const [field, label, height] of [
    ["Lead_Status", "Not Qualified", 224],
    ["Country", "Zimbabwe", 270],
  ] as const) {
    const trigger = page.locator(`[data-form-field="${field}"] .record-choice-trigger`);
    await trigger.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const before = await pageScroll();
    await trigger.click();
    await expect(panel).toHaveCSS("height", `${height}px`);
    await expect(panel.getByRole("textbox")).toHaveCount(field === "Country" ? 1 : 0);
    if (field === "Country") {
      const search = panel.getByRole("textbox");
      await search.fill("Korea");
      await expect(list.getByRole("option")).toHaveText(["North Korea", "South Korea"]);
      await expect(panel).toHaveCSS("height", "116px");
      await panel.getByRole("button", { name: "Clear search query" }).click();
      await expect(panel).toHaveCSS("height", "270px");
    }
    await expect.poll(listFits).toBe(true);
    const listBox = await list.boundingBox();
    if (!listBox) throw new Error("Missing choice list");
    await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2);
    await page.mouse.wheel(0, 20_000);
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect.poll(() => rowFits(label)).toBe(true);
    await page.mouse.wheel(0, 400);
    await waitForMotion(list);
    expect(await pageScroll()).toEqual(before);
    const row = await list.getByRole("option", { name: label, exact: true }).boundingBox();
    if (!row) throw new Error("Missing choice row");
    await page.mouse.click(row.x + row.width / 2, row.y + row.height / 2);
    await expect(trigger).toContainText(label);

    await trigger.click();
    await expect.poll(() => rowFits(label)).toBe(true);
    expect(await pageScroll()).toEqual(before);
    await page.keyboard.press("Escape");
  }

  await page.setViewportSize({ width: 1485, height: 400 });
  const country = page.locator('[data-form-field="Country"] .record-choice-trigger');
  await country.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await country.click();
  await expect.poll(async () => (await panel.boundingBox())?.height).toBeLessThan(270);
  await expect.poll(listFits).toBe(true);
  await expect.poll(() => rowFits("Zimbabwe")).toBe(true);
  await page.keyboard.press("Escape");

  const createRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname === "/crm/v2.2/Leads",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await createRequest).postDataJSON().data[0]).toMatchObject({
    Lead_Status: "Not Qualified",
    Country: "Zimbabwe",
  });
  await expect(page.locator("[data-record-header]")).toContainText("Form Lead One");
});

test("create and edit save with ADR write envelopes and changed fields only", async ({ page }) => {
  await openCreate(page);
  await fillRequired(page);
  const createRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname === "/crm/v2.2/Leads",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const request = await createRequest;
  expect(request.postDataJSON().data[0]).toMatchObject({
    Company: "Form Company One",
    Last_Name: "Form Lead One",
  });
  await expect(page.locator("[data-record-header]")).toContainText("Form Lead One");
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Company", exact: true })).toHaveValue(
    "Form Company One",
  );
  const editStrip = await page.locator("[data-record-form-strip]").boundingBox();
  if (!editStrip) throw new Error("Missing edit strip");
  expectWithin1(editStrip.x, 314);
  expectWithin1(editStrip.y, 50);
  expectWithin1(editStrip.height, 57);
  await page.getByRole("textbox", { name: "Company", exact: true }).fill("Updated Form Company");
  const updateRequest = page.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      /\/crm\/v2\.2\/Leads\/[^/]+$/.test(new URL(request.url()).pathname),
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await updateRequest).postDataJSON()).toEqual({
    data: [{ Company: "Updated Form Company" }],
    seen: { Company: "Form Company One" },
  });
  await expect(page.locator("[data-record-header]")).toContainText("Updated Form Company");
});

test("Save and New clears the form and leaves a saved record in the list", async ({ page }) => {
  const { org, list } = await openCreate(page);
  await fillRequired(page, "New");
  await page.getByRole("button", { name: "Save and New", exact: true }).click();
  await expect(page).toHaveURL(moduleCreatePath(org.slug, "Leads"));
  await expect(page.getByRole("textbox", { name: "Company", exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(`${list}?page=2&per_page=10`);
  await page.goto(list);
  await expect(page.getByRole("link", { name: "Form Lead New", exact: true })).toBeVisible();
});

test("blocked save keeps the form, values and error banner below the strip", async ({
  page,
  pageErrors,
}) => {
  await openCreate(page);
  await fillRequired(page, "Net");
  let blocked = true;
  await page.route("**/crm/v2.2/Leads", async (route) => {
    if (route.request().method() === "POST" && blocked) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const banner = page.locator("[data-record-form-error-banner]");
  await expect(banner).toHaveText(FORM_SAVE_GENERIC_ERROR_MESSAGE);
  const failedSave = pageErrors.findIndex(
    (error) => error.includes("net::ERR_FAILED") && error.endsWith("/crm/v2.2/Leads"),
  );
  if (failedSave !== -1) pageErrors.splice(failedSave, 1);
  await expect(page.getByRole("textbox", { name: "Company", exact: true })).toHaveValue(
    "Form Company Net",
  );
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  const strip = await page.locator("[data-record-form-strip]").boundingBox();
  const bannerBox = await banner.boundingBox();
  if (!strip || !bannerBox) throw new Error("Missing strip or banner");
  expectWithin1(bannerBox.y, strip.y + strip.height);
  await expect(banner).toHaveCSS("color", await tokenValue(page, "color", "--color-form-error"));
  await expectNoA11yViolations(page, {
    exclude: [
      "#record-form-Salutation-value.record-prefix-empty",
      ".record-form-clear-address > span",
    ],
  });
  blocked = false;
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-record-header]")).toContainText("Form Lead Net");
});

test("client validation keeps the form open, shows messages and focuses Company", async ({
  page,
}) => {
  await openCreate(page);
  const saveRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname === "/crm/v2.2/Leads",
    { timeout: 2_000 },
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Company cannot be empty.", { exact: true })).toBeVisible();
  await expect(page.getByText("Last Name cannot be empty.", { exact: true })).toBeVisible();
  const company = page.getByRole("textbox", { name: "Company", exact: true });
  await expect(company).toHaveAttribute("aria-invalid", "true");
  await expect(company).toBeFocused();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  await expect(saveRequest).rejects.toThrow();
});

test("server field errors keep the form open and focus Company", async ({ page, pageErrors }) => {
  await openCreate(page);
  await page.getByRole("textbox", { name: "Last Name", exact: true }).fill("Validation Lead");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const company = page.getByRole("textbox", { name: "Company", exact: true });
  await expect(company).toHaveAttribute("aria-invalid", "true");
  await expect(company).toBeFocused();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  ignoreFailedResponses(pageErrors, [400]);
});

test("invalid email shows a format message without saving", async ({ page }) => {
  await openCreate(page);
  await fillRequired(page);
  await page.getByRole("textbox", { name: "Email", exact: true }).fill("not-an-email");
  const saveRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname === "/crm/v2.2/Leads",
    { timeout: 2_000 },
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Please enter a valid Email.", { exact: true })).toBeVisible();
  await expect(saveRequest).rejects.toThrow();
});

test("a decimal employee count stays in the field, shows a format message and blocks the save", async ({
  page,
}) => {
  await openCreate(page);
  await fillRequired(page);
  const employees = page.getByRole("textbox", { name: "No. of Employees", exact: true });
  await employees.fill("12.5");
  await employees.press("Tab");
  const saveRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && new URL(request.url()).pathname === "/crm/v2.2/Leads",
    { timeout: 2_000 },
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(employees).toHaveValue("12.5");
  const message = page.getByText("Please enter a valid No. of Employees.", { exact: true });
  await expect(message).toBeVisible();
  await expect(employees).toHaveAttribute("aria-invalid", "true");
  await expect(employees).toBeFocused();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  await expect(saveRequest).rejects.toThrow();
  await employees.fill("12");
  await employees.press("Tab");
  await expect(message).toBeHidden();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-record-header]")).toContainText("Form Lead One");
});

test("validation and unsaved dialog visuals match record-detail tokens", async ({ page }) => {
  await openCreate(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const companyField = page.locator("[data-form-field=Company]");
  const message = companyField.getByText("Company cannot be empty.", { exact: true });
  const frame = companyField.locator(".record-input-frame");
  await expect(message).toBeVisible();
  // Both at once: the page may still be scrolling to the first field with an error.
  const gap = await companyField.evaluate((field, text) => {
    const shown = [...field.querySelectorAll("*")].filter((one) => one.textContent === text).at(-1);
    const box = field.querySelector(".record-input-frame");
    if (!shown || !box) throw new Error("Missing validation geometry");
    return shown.getBoundingClientRect().top - box.getBoundingClientRect().bottom;
  }, "Company cannot be empty.");
  expectWithin1(gap, 4);
  const errorInk = await tokenColor(page, "--color-form-error");
  await expect(message).toHaveCSS("color", errorInk);
  await expectType(page, message, "--text-sm", "--font-weight-normal");
  await expect(frame).toHaveCSS("border-top-color", errorInk);
  await expect(frame).toHaveCSS("border-top-width", "1px");
  await expect(frame).toHaveCSS("border-right-width", "1px");
  await expect(frame).toHaveCSS("border-bottom-width", "1px");
  await expect(frame).toHaveCSS("border-left-width", "1px");
  await page.getByRole("textbox", { name: "Company", exact: true }).fill("Dirty");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  const panel = dialog.locator("xpath=..");
  await waitForMotion(panel);
  await expect(panel).toHaveCSS("transform", "none");
  const modalBox = await panel.boundingBox();
  if (!modalBox) throw new Error("Missing dialog");
  const dialogWidth = px(await tokenLength(page, "--size-dialog-width"));
  expectWithin1(modalBox.width, dialogWidth);
  const cornerRadius = px(await tokenLength(page, "--radius-create-menu"));
  await expect(panel).toHaveCSS("border-radius", `0px 0px ${cornerRadius}px ${cornerRadius}px`);
  const title = dialog.getByRole("heading");
  const titleBox = await title.boundingBox();
  if (!titleBox) throw new Error("Missing dialog title");
  const paddingTop = px(await tokenLength(page, "--size-confirm-dialog-padding-block-start"));
  const paddingInline = px(await tokenLength(page, "--size-confirm-dialog-padding-inline"));
  const paddingBottom = px(await tokenLength(page, "--size-confirm-dialog-padding-block-end"));
  expectWithin1(titleBox.y - modalBox.y, paddingTop);
  expectWithin1(titleBox.x - modalBox.x, paddingInline);
  const backdrop = dialog
    .locator('xpath=ancestor::*[contains(@class,"inset-0")][1]')
    .locator(".crm-dialog-backdrop");
  const backdropColor = await backdrop.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  const expectedBackdrop = await sampleBackdropFromOverlayToken(page);
  const actualBackdrop = await sampleComputedBackground(page, backdropColor);
  expectRgbaClose(actualBackdrop, expectedBackdrop);
  const stay = page.getByRole("button", { name: "Stay Here", exact: true });
  const leave = page.getByRole("button", { name: "Yes, Leave Page", exact: true });
  const stayBox = await stay.boundingBox();
  const leaveBox = await leave.boundingBox();
  if (!stayBox || !leaveBox) throw new Error("Missing dialog actions");
  expectWithin1(stayBox.height, 32);
  expectWithin1(leaveBox.height, 32);
  const stayWidth = px(await tokenLength(page, "--size-unsaved-dialog-stay-width"));
  const leaveWidth = px(await tokenLength(page, "--size-unsaved-dialog-leave-width"));
  const actionInset = px(await tokenLength(page, "--size-form-action-padding-inline"));
  expectWithin1(
    stayBox.width,
    Math.max(stayWidth, (await inlineContentWidth(stay)) + 2 * actionInset),
  );
  expectWithin1(
    leaveBox.width,
    Math.max(leaveWidth, (await inlineContentWidth(leave)) + 2 * actionInset),
  );
  expectWithin1(leaveBox.x - (stayBox.x + stayBox.width), 10.5);
  expectWithin1(modalBox.y + modalBox.height - (leaveBox.y + leaveBox.height), paddingBottom);
  await expect(stay).toHaveCSS("border-radius", `${cornerRadius}px`);
  await expect(leave).toHaveCSS("border-radius", `${cornerRadius}px`);
  await expect(stay).toHaveCSS("border-top-width", "1px");
  await expect(stay).toHaveCSS(
    "border-top-color",
    await tokenColor(page, "--color-unsaved-dialog-stay-border"),
  );
  await expect(stay).toHaveCSS("color", await tokenColor(page, "--color-unsaved-dialog-stay-text"));
  await expect(leave).toHaveCSS(
    "color",
    await tokenColor(page, "--color-unsaved-dialog-leave-text"),
  );
  await expectType(page, stay, "--text-md", "--font-weight-normal");
  await expectType(page, leave, "--text-md", "--font-weight-semibold");
  await expectLinearGradientUsesColors(
    page,
    stay,
    "--color-unsaved-dialog-stay-start",
    "--color-unsaved-dialog-stay-end",
  );
  await expectLinearGradientUsesColors(
    page,
    leave,
    "--color-unsaved-dialog-leave-start",
    "--color-unsaved-dialog-leave-end",
  );
});

test("dirty cancel opens unsaved dialog; Stay Here and Leave Page behave correctly", async ({
  page,
}) => {
  const { list } = await openCreate(page);
  await page.getByRole("textbox", { name: "Company", exact: true }).fill("Dirty Company");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "You have not saved your changes." });
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "Stay Here", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Yes, Leave Page", exact: true }).click();
  await expect(page).toHaveURL(`${list}?page=2&per_page=10`);
});

test("a changed form asks before an in-app link, Back or a reload; a clean or saved one does not", async ({
  page,
}) => {
  const { list } = await openCreate(page);
  const dialog = page.getByRole("alertdialog", { name: "You have not saved your changes." });
  const sidebarAccounts = page.getByRole("link", { name: "Accounts", exact: true }).first();
  await page.getByRole("textbox", { name: "Company", exact: true }).fill("Dirty Company");
  await sidebarAccounts.click();
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "Stay Here", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Company", exact: true })).toHaveValue(
    "Dirty Company",
  );
  await page.goBack();
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "Stay Here", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  let reloadQuestion = "";
  page.once("dialog", (question) => {
    reloadQuestion = question.type();
    void question.dismiss();
  });
  await page.reload({ timeout: 3000 }).catch(() => {});
  expect(reloadQuestion).toBe("beforeunload");
  await page.goBack();
  await expect(dialog).toBeVisible();
  await page.getByRole("button", { name: "Yes, Leave Page", exact: true }).click();
  await expect(page).toHaveURL(`${list}?page=2&per_page=10`);

  await page.getByRole("link", { name: "Create Lead", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  await fillRequired(page, "Guard");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-record-header]")).toContainText("Form Lead Guard");
  await sidebarAccounts.click();
  await expect(page).toHaveURL(/\/tab\/Accounts\//);
  await expect(dialog).toBeHidden();
  await page.goBack();
  await expect(page.locator("[data-record-header]")).toContainText("Form Lead Guard");
});

test("Cancel on Edit returns to detail; the actual owner dialog opens", async ({ page }) => {
  const { list } = await openCreate(page);
  await page.getByRole("button", { name: "Open owner picker", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Select User", exact: true })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.goto(list);
  await page.locator("table tbody tr").first().getByRole("link").first().click();
  await expect(page.locator("[data-record-header]")).toBeVisible();
  const detail = page.url();
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit Lead" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(detail);
});

test("Create geometry follows record-detail Visual layout and passes accessibility", async ({
  page,
}) => {
  const { org } = await openCreate(page);
  await page.evaluate(() => document.fonts.ready);
  await assertLeadFormVisualLayout(page, org.slug, "lead-create");
});

test("Edit geometry follows record-detail Visual layout and passes accessibility", async ({
  page,
}) => {
  const { org } = await openCreate(page);
  await fillRequired(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("[data-record-header]")).toContainText("Form Lead One");
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit Lead" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await assertLeadFormVisualLayout(page, org.slug, "lead-edit");
});

async function measureBounds(locator: import("@playwright/test").Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Expected a rendered measurement target");
  return box;
}

async function cssNumber(locator: import("@playwright/test").Locator, property: string) {
  return locator.evaluate(
    (element, name) => Number.parseFloat(getComputedStyle(element).getPropertyValue(name)),
    property,
  );
}

/** record-detail.md › Layout › Visual layout: the four rows MEP-228 measured for the form. */
test("Email Opt Out checkbox, form ink baselines and portrait ink match the measured rows", async ({
  page,
}) => {
  await openCreate(page);
  await resizeNavigationRailToMaximum(page);
  await page.evaluate(() => document.fonts.ready);
  const measured: Record<string, number> = {};
  const failures: string[] = [];
  // Every row is measured first and reported together, so one run shows every offset.
  function check(label: string, actual: number, target: number, tolerance = 0.5) {
    measured[label] = Number(actual.toFixed(2));
    const delta = Math.abs(actual - target);
    if (delta > tolerance)
      failures.push(
        `${label}: actual=${measured[label]} target=${target} delta=${Number(delta.toFixed(2))}`,
      );
  }

  // Email Opt Out checkbox: 15 × 15 px box at x 558, y 754 — 5 px inside the input column,
  // 10 px below the row top, 9 px above its bottom and 42 px after the label.
  const checkboxRow = await measureBounds(
    page.locator('[data-form-field="Email_Opt_Out"] .record-form-row'),
  );
  const checkboxSlot = await measureBounds(
    page.locator('[data-form-field="Email_Opt_Out"] [data-record-form-control-slot]'),
  );
  const checkboxLabel = await measureBounds(
    page.locator('[data-form-field="Email_Opt_Out"] .record-form-row__label'),
  );
  const checkbox = page.locator(
    '[data-form-field="Email_Opt_Out"] [data-record-form-control-slot] label > span[aria-hidden="true"]',
  );
  const box = await measureBounds(checkbox);
  check("checkbox.x", box.x, 558);
  check("checkbox.y", box.y, 754);
  check("checkbox.width", box.width, 15);
  check("checkbox.height", box.height, 15);
  check("checkbox.insetStart", box.x - checkboxSlot.x, 5);
  check("checkbox.insetTop", box.y - checkboxRow.y, 10);
  check("checkbox.insetBottom", checkboxRow.y + checkboxRow.height - (box.y + box.height), 9);
  check("checkbox.afterLabel", box.x - (checkboxLabel.x + checkboxLabel.width), 42);
  check("checkbox.borderTopWidth", await cssNumber(checkbox, "border-top-width"), 2);
  check("checkbox.radius", await cssNumber(checkbox, "border-top-left-radius"), 2.5, 0.5);
  await expect(checkbox).toHaveCSS(
    "border-color",
    await tokenColor(page, "--color-control-border"),
  );
  await expect(checkbox).toHaveCSS("background-color", "rgb(255, 255, 255)");

  // Form text baselines: section heading ink y 273.5–283.5, inputs stay at y 312–346,
  // row 1 label ink top y 324 and value ink top y 323.5–324, row 2 placeholder y 378.
  const headingInk = await textSolidInkBand(
    page.getByRole("heading", { name: "Lead Information", exact: true }),
  );
  check("heading.inkTop", headingInk.top, 273.5);
  check("heading.inkBottom", headingInk.top + headingInk.height, 283.5);
  const ownerInput = await measureBounds(
    page.locator('[data-form-field="Owner"] .record-choice-shell'),
  );
  const ownerLabelInk = await textSolidInkBand(
    page.locator('[data-form-field="Owner"] .record-form-row__label'),
  );
  const ownerValueInk = await textSolidInkBand(
    page.locator('[data-form-field="Owner"] .record-choice-trigger'),
  );
  const companyInput = await measureBounds(
    page.locator('[data-form-field="Company"] .record-input-frame'),
  );
  check("owner.inputTop", ownerInput.y, 312);
  check("owner.inputBottom", ownerInput.y + ownerInput.height, 346);
  check("owner.labelInkTop", ownerLabelInk.top, 324);
  check("owner.labelInkBottom", ownerLabelInk.top + ownerLabelInk.height, 334.5);
  check("owner.valueInkTop", ownerValueInk.top, 324);
  check("owner.valueInkBottom", ownerValueInk.top + ownerValueInk.height, 334);
  check("owner.labelValueDelta", ownerLabelInk.top - ownerValueInk.top, 0);
  check("company.inputTop", companyInput.y, 312);
  const firstNameRow = await measureBounds(
    page.locator('[data-form-field="First_Name"] .record-form-row'),
  );
  const firstNameLabelInk = await textSolidInkBand(
    page.locator('[data-form-field="First_Name"] .record-form-row__label'),
  );
  const prefixInk = await textSolidInkBand(
    page.locator('[data-form-field="First_Name"] [data-part="empty-value"]'),
  );
  check("firstName.rowTop", firstNameRow.y, 366);
  check("firstName.labelInkTop", firstNameLabelInk.top, 378.5);
  check("firstName.placeholderInkTop", prefixInk.top, 378);
  check("firstName.placeholderInkBottom", prefixInk.top + prefixInk.height, 388);

  // Portrait icon: 48 px disc at x 344 y 170, 16 × 15.5 px head at x 360 y 185, body joined
  // at y 201 and 16 px wide there, 34 px wide at y 207.5 before it merges with the ring.
  const profile = page.getByRole("img", { name: "Lead Image", exact: true });
  const disc = await measureBounds(profile);
  check("portrait.discX", disc.x, 344);
  check("portrait.discY", disc.y, 170);
  check("portrait.discSize", disc.width, 48);
  check("portrait.ringWidth", await cssNumber(profile, "border-top-width"), 1);
  const head = await measureBounds(profile.locator("ellipse"));
  check("portrait.headX", head.x, 360);
  check("portrait.headY", head.y, 185);
  check("portrait.headWidth", head.width, 16);
  check("portrait.headHeight", head.height, 15.5);
  const silhouette = profile.locator("path");
  check(
    "portrait.bodyTop",
    disc.y + (await silhouette.evaluate((element) => (element as SVGGeometryElement).getBBox().y)),
    201,
  );
  const bodyWidths = await silhouette.evaluate((element) => {
    const path = element as SVGGeometryElement;
    return [31.01, 37.51].map((y) => {
      let halfWidth = 0;
      for (let x = 24; x <= 48; x += 0.05) {
        if (path.isPointInFill(new DOMPoint(x, y))) halfWidth = x - 24;
      }
      return halfWidth * 2;
    });
  });
  check("portrait.bodyWidthAtJoin", bodyWidths[0] ?? Number.NaN, 16);
  check("portrait.bodyWidthAtRingGap", bodyWidths[1] ?? Number.NaN, 34);
  await expect(profile).toHaveCSS(
    "border-color",
    await tokenColor(page, "--color-form-portrait-ring"),
  );
  await expect(profile.locator("svg")).toHaveCSS(
    "color",
    await tokenColor(page, "--color-form-portrait"),
  );

  await test.info().attach("mep-234-form-measurements", {
    body: JSON.stringify(measured, null, 2),
    contentType: "application/json",
  });
  console.log("MEP234_FORM_MEASUREMENTS", JSON.stringify(measured));
  const shot = process.env.PAPERCLIP_RUN_SCRATCH_DIR;
  if (shot) await page.screenshot({ path: join(shot, "lead-create-parity.png") });
  expect(failures, failures.join("\n")).toEqual([]);
});

test("at 1440 px no form control reaches past the card's right edge", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCreate(page);
  await expect(page.locator("[data-form-field=Company] input")).toBeVisible();
  const overflow = await page.evaluate(() => {
    const card = document.querySelector(".record-form-card")?.getBoundingClientRect();
    if (!card) return ["no card"];
    return [...document.querySelectorAll(".record-form-card [data-form-field] .record-control")]
      .filter((control) => control.getBoundingClientRect().right > card.right + 0.5)
      .map((control) => control.closest("[data-form-field]")?.getAttribute("data-form-field"));
  });
  expect(overflow).toEqual([]);
});
