import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";
import { tokenValue } from "./support/typography";

test("module settings share a tab line and the measured subtab introductions", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 771 });
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const base = `/crm/${slug}/settings`;
  const card = page.locator(".settings-card");
  const tabs = card.locator("[data-settings-tabs]");

  for (const [path, name, tab] of [
    ["modules", "Modules", "Modules"],
    ["web-tabs", "Web Tab", "Web Tabs"],
    ["global-sets", "Global Sets", "Global Sets"],
    ["field-masking", "Field Masking", "Field Masking"],
    ["team-selling", "Team Selling", "Deal Management"],
  ] as const) {
    await page.goto(`${base}/${path}`);
    await expect(tabs.getByRole("link")).toHaveText([
      "Modules",
      "Web Tabs",
      "Global Sets",
      "Field Masking",
      "Deal Management",
    ]);
    await expect(tabs.getByRole("link", { name: tab, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const heading = card.getByRole("heading", { name, exact: true });
    await expect(heading).toHaveCSS("font-size", "18px");
    await expect(heading).toHaveCSS(
      "font-weight",
      await tokenValue(page, "font-weight", "--font-weight-semibold"),
    );
    const [tabBox, headingBox] = await Promise.all([tabs.boundingBox(), heading.boundingBox()]);
    if (!tabBox || !headingBox) throw new Error("Expected tabs and a heading");
    expect(headingBox.y - tabBox.y - tabBox.height).toBe(26);

    if (path === "team-selling") {
      const drawing = card.locator('svg[viewBox="0 0 350 230"]');
      await expect(drawing).toHaveCSS("width", "350px");
      await expect(drawing).toHaveCSS("height", "230px");
      const copy = drawing.locator("xpath=following-sibling::p[1]");
      await expect(copy).toHaveCSS("max-width", "610px");
      const start = card.getByRole("button", { name: "Get Started" });
      const [copyBox, startBox] = await Promise.all([copy.boundingBox(), start.boundingBox()]);
      if (!copyBox || !startBox) throw new Error("Expected team selling introduction");
      expect(startBox.y - copyBox.y - copyBox.height).toBe(20);
      continue;
    }

    const intro = heading.locator("xpath=../following-sibling::p[1]");
    await expect(intro).toHaveCSS("font-size", "14px");
    const introBox = await intro.boundingBox();
    if (!introBox) throw new Error("Expected a description");
    expect(introBox.y - headingBox.y - headingBox.height).toBe(8);
    if (path === "web-tabs") {
      await expect(intro).toHaveCSS("max-width", "880px");
      await expect(card.getByRole("table").locator("..")).toHaveCSS("height", "48px");
      await expect(card.getByRole("table").locator("..")).toHaveCSS("border-radius", "6px");
      await expect(card.getByRole("row")).toHaveText("No Records Found");
    }
    if (path === "global-sets") {
      const field = card.getByRole("searchbox");
      await expect(field).toHaveCSS("width", "218px");
      await expect(field).toHaveCSS("height", "34px");
      await expect(card.getByRole("columnheader")).toHaveText([
        "Global Set Name",
        "Used In",
        "Created By:",
        "Modified By:",
      ]);
      const searchBox = await field.boundingBox();
      if (!searchBox) throw new Error("Expected the global set search");
      expect(searchBox.y - introBox.y - introBox.height).toBe(20);
    }
    if (path === "field-masking") {
      const toggle = card.getByRole("switch", { name: "Field Masking" });
      await expect(toggle).toHaveCSS("width", "30px");
      await expect(toggle).toHaveCSS("height", "18px");
      await toggle.press("Space");
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      const footer = card.locator("footer");
      await expect(footer).toHaveCSS("border-top-width", "1px");
      const [cardBox, footerBox] = await Promise.all([card.boundingBox(), footer.boundingBox()]);
      if (!cardBox || !footerBox) throw new Error("Expected a card footer");
      expect(cardBox.y + cardBox.height - footerBox.y - footerBox.height).toBe(1);
      await footer.getByRole("button", { name: "Cancel" }).click();
      await expect(toggle).toHaveAttribute("aria-checked", "false");
    }
  }
});

test("settings list headers and toolbars share the card geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}/settings`;
  const card = page.locator(".settings-card");
  for (const { path, title, search, action } of [
    { path: "cadences", title: "Cadences", search: "Search", action: "Create Cadence" },
    {
      path: "approval-processes",
      title: "Approval Processes",
      search: "Search",
      action: "Create Approval Process",
    },
    {
      path: "schedules",
      title: "Schedules",
      search: /Search schedules/i,
      action: "Create New Schedule",
    },
  ]) {
    await page.goto(`${base}/${path}`);
    const heading = card.getByRole("heading", { name: title, exact: true });
    const field = card.getByRole("searchbox", { name: search });
    const create = card.getByText(action, { exact: true });
    await expect(card).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(heading).toHaveCSS("font-size", "20px");
    await expect(field).toHaveCSS("width", "218px");
    await expect(field).toHaveCSS("height", "34px");
    await expect(create).toHaveCSS("height", "32px");
    await expect(create).toHaveCSS("border-radius", "6px");
    const [surface, titleBox, searchBox, actionBox, tableBox] = await Promise.all([
      card.boundingBox(),
      heading.boundingBox(),
      field.boundingBox(),
      create.boundingBox(),
      card.getByRole("table").boundingBox(),
    ]);
    if (!surface || !titleBox || !searchBox || !actionBox || !tableBox) {
      throw new Error("Expected visible list controls");
    }
    expect(titleBox.x - surface.x).toBe(30);
    expect(searchBox.x).toBe(titleBox.x);
    expect(actionBox.x).toBeGreaterThan(searchBox.x + searchBox.width);
    expect(actionBox.y - searchBox.y).toBe(1);
    expect(tableBox.y).toBeGreaterThanOrEqual(searchBox.y + searchBox.height);
    const head = card.getByRole("columnheader").first();
    await expect(head).toHaveCSS("font-size", "14px");
    await expect(head).toHaveCSS("text-transform", "none");
  }
  await page.locator("html").evaluate((html) => html.setAttribute("data-mode", "night"));
  await expect(card).toHaveCSS("background-color", "rgb(27, 32, 44)");
  await page.setViewportSize({ width: 390, height: 812 });
  await expect(card.getByRole("searchbox")).toBeVisible();
  await expect(card.getByRole("button", { name: "Create New Schedule" })).toBeVisible();
});

test("storage keeps search within the table and email compose uses the measured controls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}/settings`;
  const card = page.locator(".settings-card");

  await page.goto(`${base}/storage`);
  const header = card.getByRole("columnheader", { name: /^Module/ });
  const search = header.getByRole("button", { name: "Search modules" });
  await search.click();
  const field = header.getByRole("searchbox", { name: "Search modules" });
  await expect(field).toBeFocused();
  await field.press("Escape");
  await expect(search).toBeFocused();
  await expect(card.getByRole("button", { name: "Measure again" })).toBeVisible();
  await expect(card.getByRole("columnheader", { name: "Storage" })).toHaveCSS(
    "text-align",
    "right",
  );

  await page.goto(`${base}/email-configuration/email-compose-settings`);
  await expect(card.getByLabel("Default Font Family")).toHaveCSS("width", "356px");
  await expect(card.getByLabel("Default Font Size")).toHaveCSS("width", "150px");
  const preview = card.getByRole("figure");
  await expect(preview).toHaveCSS("width", "570px");
  await expect(preview).toHaveCSS("height", "120px");
  await expect(preview.getByText("Preview", { exact: true })).toBeVisible();
});

test("web forms have a measured help flag and reports scroll choices above folder management", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}`;

  await page.goto(`${base}/settings/webforms`);
  const flag = page.getByTestId("contextual-help-marker");
  const startHeading = page.getByRole("heading", {
    name: "Convert your website visitors into customers",
  });
  await expect(startHeading).toHaveCSS("font-size", "18px");
  await expect(startHeading).toHaveCSS(
    "font-weight",
    await tokenValue(page, "font-weight", "--font-weight-semibold"),
  );
  await expect(startHeading).toHaveCSS("text-align", "center");
  const illustrations = page.getByTestId("webforms-empty-state").getByRole("list");
  await expect(illustrations.getByRole("listitem")).toHaveCount(3);
  await expect(
    startHeading.locator("..").locator("xpath=following-sibling::*[1]"),
  ).toHaveJSProperty("tagName", "UL");
  await expect(flag).toHaveCSS("width", "26px");
  await expect(flag).toHaveCSS("height", "44px");
  expect(await flag.evaluate((element) => getComputedStyle(element, "::before").clipPath)).toBe(
    "polygon(0px 50%, 100% 0px, 100% 100%)",
  );

  await page.goto(`${base}/tab/Reports`);
  const folder = page.getByRole("button", { name: "All Reports", exact: true });
  await folder.click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("option", { name: "All Reports", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await menu.getByRole("textbox", { name: "Search Folder" }).fill("My Reports");
  await expect(menu.getByRole("option")).toHaveCount(1);
  await expect(menu.getByRole("button", { name: "Manage Folders" })).toBeVisible();
  await menu.getByRole("option", { name: "My Reports" }).click();
  await expect(page.getByText("No reports found")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Report Name" })).toHaveCSS(
    "text-align",
    "center",
  );
});

test("assignment, scoring, widgets and exports keep their settings actions in place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}/settings`;
  const card = page.locator(".settings-card");

  await page.goto(`${base}/assignment-rules`);
  const tabs = card.locator("[data-settings-tabs]");
  const assignment = card.getByRole("button", { name: "Create Assignment Rule" });
  await expect(tabs).toHaveCSS("height", "42px");
  await expect(assignment).toHaveCSS("height", "32px");
  await expect(assignment).toHaveCSS("gap", "6px");
  const assignmentHeading = card.getByRole("heading", { name: "Assignment Rules", exact: true });
  const [tabsBox, assignmentHeadingBox] = await Promise.all([
    tabs.boundingBox(),
    assignmentHeading.boundingBox(),
  ]);
  if (!tabsBox || !assignmentHeadingBox) throw new Error("Expected visible assignment heading");
  expect(assignmentHeadingBox.y - tabsBox.y - tabsBox.height).toBe(20);

  await page.goto(`${base}/scoring-rules`);
  const scoring = card.getByRole("heading", { name: "Scoring Rules", exact: true });
  const intro = card.getByText(/Create Scoring Rules to quantify your records/);
  const create = card.getByRole("button", { name: "New Scoring Rule" });
  await expect(intro).toHaveCSS("max-width", "830px");
  const [titleBox, buttonBox] = await Promise.all([scoring.boundingBox(), create.boundingBox()]);
  if (!titleBox || !buttonBox) throw new Error("Expected visible scoring controls");
  expect(buttonBox.x).toBe(titleBox.x);
  expect(buttonBox.y).toBeGreaterThan(titleBox.y + titleBox.height);

  await page.goto(`${base}/widgets`);
  for (const name of ["All Types", "All Modules", "All Status"]) {
    await expect(card.getByRole("option", { name, exact: true })).toHaveCount(1);
  }
  await expect(card.getByRole("button", { name: "Create New Widget" })).toHaveCSS("height", "32px");
  await expect(card.locator("[data-settings-run-switch]").getByRole("switch")).toBeVisible();
  await expect(card.locator("[data-settings-run-switch]")).toHaveCSS("border-top-width", "0px");

  await page.goto(`${base}/export-history`);
  await expect(card.getByRole("button", { name: "Start an Export" })).toHaveCSS("height", "32px");
  await expect(card.getByRole("heading", { name: "Export History" })).toHaveCSS(
    "font-size",
    "13.5px",
  );
  await card.getByRole("button", { name: "Apply Filter" }).click();
  await expect(card.getByRole("button", { name: "Clear", exact: true })).toBeVisible();
});

test("CPQ and variable empty states use their measured toolbar geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 771 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}/settings`;
  const card = page.locator(".settings-card");
  for (const [path, search, action] of [
    ["product-configurator", "Search by rule name", "Create Product Configurator"],
    ["price-rules", "Search by rule name", "Create Price Rule"],
    ["guided-selling", "Search by name", "Create Guided Selling"],
  ] as const) {
    await page.goto(`${base}/${path}`);
    const field = card.getByRole("searchbox", { name: search });
    const create = card.getByRole("button", { name: action });
    await expect(field).toHaveCSS("width", "300px");
    await expect(field).toHaveCSS("height", "34px");
    await expect(create).toBeVisible();
    await expect(card.getByRole("columnheader", { name: "Order" })).toHaveCount(0);
    const [fieldBox, createBox] = await Promise.all([field.boundingBox(), create.boundingBox()]);
    if (!fieldBox || !createBox) throw new Error("Expected visible CPQ toolbar");
    expect(createBox.x).toBeGreaterThan(fieldBox.x + fieldBox.width);
    expect(createBox.y + createBox.height / 2).toBe(fieldBox.y + fieldBox.height / 2);
  }

  await page.goto(`${base}/crmvariables`);
  const first = card.getByRole("button", { name: "Create your first CRM variable" });
  const intro = card
    .getByRole("heading", { name: "CRM Variables" })
    .locator("xpath=following-sibling::p[1]");
  const [introBox, firstBox] = await Promise.all([intro.boundingBox(), first.boundingBox()]);
  if (!introBox || !firstBox) throw new Error("Expected visible variable start controls");
  expect(firstBox.x).toBe(introBox.x);
  expect(firstBox.y - introBox.y - introBox.height).toBe(15);
});

test("API usage keeps the full-width band in view and connections fill their own column", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 771 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}/settings`;
  const card = page.locator(".settings-card");

  await page.goto(`${base}/api`);
  const band = card
    .locator(".sticky")
    .filter({ has: page.getByRole("combobox", { name: "Time span" }) });
  const chart = band.getByRole("button", { name: "Chart" });
  await expect(chart).toHaveCSS("width", "34px");
  await expect(chart).toHaveCSS("height", "32px");
  const meter = card.getByRole("progressbar", { name: "Total API Credits Consumed" });
  await expect(meter).toHaveCSS("height", "33px");
  const innerWidth = await card.evaluate((element) => element.clientWidth);
  await expect(band).toHaveCSS("width", `${innerWidth}px`);
  await card.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const [cardBox, bandBox] = await Promise.all([card.boundingBox(), band.boundingBox()]);
  if (!cardBox || !bandBox) throw new Error("Expected visible usage band");
  expect(bandBox.y - cardBox.y).toBe(1);
  await page.locator("html").evaluate((html) => html.setAttribute("data-mode", "night"));
  await expect(band).toHaveCSS("background-color", "rgb(36, 52, 77)");

  await page.goto(`${base}/connections`);
  const sidebar = card.getByRole("complementary");
  await expect(sidebar).toHaveCSS("width", "260px");
  await expect(sidebar.locator('[aria-current="page"]')).toHaveCSS("height", "33px");
  await expect(sidebar).toHaveCSS(
    "height",
    `${await card.evaluate((element) => element.clientHeight)}px`,
  );
  await card.getByRole("button", { name: "Create Connection" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Connection" });
  await dialog.getByLabel("Name", { exact: true }).fill("Sample Service");
  await dialog.getByLabel("Sign-in").selectOption("none");
  await dialog.getByLabel("Allowed hosts").fill("api.example.com");
  await dialog.getByRole("button", { name: "Save" }).click();
  const connection = card.getByRole("listitem").filter({
    has: page.getByRole("button", { name: "More actions for Sample Service" }),
  });
  await expect(connection).toHaveCSS("width", "245px");
  await expect(connection).toHaveCSS("height", "197px");
  await page.setViewportSize({ width: 390, height: 771 });
  await expect(card.getByRole("button", { name: "Create Connection" })).toBeVisible();
  await expect(connection).toBeVisible();
  expect(await card.evaluate((element) => element.scrollWidth)).toBe(
    await card.evaluate((element) => element.clientWidth),
  );
});

test("empty settings show three illustrated features and Social opens on a surface", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1485, height: 812 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}`;
  const card = page.locator(".settings-card");
  for (const [path, title, action] of [
    ["segmentation", "Segmentation", "Get Started"],
    ["wizard", "Wizards", "Create Wizard"],
    ["territories", "Territory Management", "Get Started"],
  ] as const) {
    await page.goto(`${base}/settings/${path}`);
    const start = card.getByRole("region", { name: title });
    await expect(start.getByRole("heading", { name: title, exact: true })).toHaveCSS(
      "font-size",
      "20px",
    );
    const features = start.getByRole("list").getByRole("listitem");
    await expect(features).toHaveCount(3);
    await expect(features.first()).toHaveCSS("border-top-width", "0px");
    await expect(start.getByRole("button", { name: action })).toHaveCSS("height", "32px");
  }

  await page.goto(`${base}/tab/Social`);
  await expect(page.getByRole("region", { name: "Social introduction" })).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
});
