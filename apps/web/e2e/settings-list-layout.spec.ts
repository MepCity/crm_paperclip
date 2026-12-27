import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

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

  await page.goto(`${base}/export-history`);
  await expect(card.getByRole("button", { name: "Start an Export" })).toHaveCSS("height", "32px");
  await expect(card.getByRole("heading", { name: "Export History" })).toHaveCSS(
    "font-size",
    "14px",
  );
  await card.getByRole("button", { name: "Apply Filter" }).click();
  await expect(card.getByRole("button", { name: "Clear", exact: true })).toBeVisible();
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
