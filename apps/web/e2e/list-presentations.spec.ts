import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { waitForMotion } from "./support/geometry";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";
import { tokenValue } from "./support/typography";

test("a list keeps its presentation through a reload and the way back from a record", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1512, height: 771 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(moduleListDefaultPath(org.slug, "Campaigns"));
  const tile = (name: string) => page.getByRole("button", { name: `${name} presentation` });

  await tile("Sheet").click();
  await expect(page).toHaveURL(/presentation=sheet/);
  const grid = page.getByRole("grid");
  const firstCell = grid.getByRole("gridcell").and(grid.locator("[data-sheet-cell]")).first();
  await expect(firstCell).toBeVisible();
  await expect(grid.getByRole("columnheader", { name: "#" })).toHaveCount(0);
  await firstCell.hover();
  await expect(firstCell).toHaveCSS("height", "35px");
  const ink = await tokenValue(page, "color", "--color-text");
  await expect(firstCell).toHaveCSS("box-shadow", `${ink} 0px 0px 0px 1px inset`);
  await page.reload();
  await expect(grid).toBeVisible();
  await grid.getByRole("link").first().click();
  await expect(grid).toHaveCount(0);
  await page.goBack();
  await expect(tile("Sheet")).toHaveAttribute("aria-pressed", "true");

  await tile("Chart").click();
  await expect(page.getByRole("combobox", { name: "Group By" })).toHaveValue("Created_Time");
  await expect(page.getByRole("button", { name: "Sort", exact: true })).toBeDisabled();
  const chart = page.getByRole("region", { name: "Campaigns chart" });
  const group = chart.getByRole("combobox", { name: "Group By" });
  const period = chart.getByRole("combobox", { name: "Period", exact: true });
  const groupBounds = await group.boundingBox();
  const periodBounds = await period.boundingBox();
  expect(groupBounds).not.toBeNull();
  expect(periodBounds).not.toBeNull();
  expect(Math.abs((groupBounds?.y ?? 0) - (periodBounds?.y ?? 0))).toBeLessThan(2);
  await expect(chart.getByRole("button", { name: "Add a grouping" })).toHaveCSS("width", "18px");

  const date = chart.getByRole("combobox", { name: "Date for the period", exact: true });
  await chart.evaluate((element) => {
    element.style.width = "960px";
  });
  for (const control of [date, period]) {
    expect((await control.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(130);
  }
  await chart.evaluate((element) => {
    element.style.width = "720px";
  });
  for (const control of [date, period]) {
    expect((await control.boundingBox())?.width ?? 0).toBeLessThan(130);
    await expect(control).toHaveCSS("text-overflow", "ellipsis");
  }

  await tile("Timeline").click();
  await expect(page.getByRole("region", { name: "Campaigns timeline" })).toBeVisible();

  await tile("Split").click();
  const form = page.getByRole("region", { name: "Create Split View" });
  await expect(form.getByRole("heading", { name: "Create Split View" })).toHaveCSS(
    "font-size",
    "17px",
  );
  await expect(form.getByRole("button", { name: "Back" })).toHaveCount(0);
  await form.getByRole("textbox", { name: "Name" }).fill("By status");
  await form.getByRole("button", { name: /Split By/ }).click();
  await page.getByRole("option", { name: "Status", exact: true }).click();
  await form.getByRole("button", { name: "Splits" }).click();
  await page.locator("[role=option]").nth(0).click();
  await page.locator("[role=option]").nth(1).click();
  await page.keyboard.press("Escape");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/split=[\w-]+/);
  await expect(page.locator("[data-part=split] > section")).toHaveCount(2);

  // Without anything in the address the last choice in this module decides.
  await page.goto(moduleListDefaultPath(org.slug, "Campaigns"));
  await expect(tile("Split")).toHaveAttribute("aria-pressed", "true");
});

test("the presentation menu opens prepared views and moves the split control", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 771 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const sample = await page.request.post("/crm/v2.2/Leads", {
    headers: { "X-CRM-ORG": org.slug, Origin: new URL(page.url()).origin },
    data: {
      data: [
        {
          Last_Name: "Tile sample",
          Company: "Example Company",
          Designation: "Regional Operations Coordinator",
          Lead_Source: "Advertisement",
        },
      ],
    },
  });
  expect(sample.ok()).toBe(true);
  const leads = moduleListDefaultPath(org.slug, "Leads");
  await page.goto(leads);
  const arrow = page.getByRole("button", { name: "More presentations" });
  await arrow.click();
  const menu = page.getByRole("menu", { name: "More presentations", exact: true });
  await waitForMotion(menu);
  const kinds = menu.getByRole("menuitem");
  await expect(kinds).toHaveText(["Custom List View", "Tile View", "Table View"]);
  await expect(kinds.first()).toHaveCSS("height", "30px");
  await expect(menu.locator("..")).toHaveCSS("width", "210px");
  await menu.getByRole("menuitem", { name: "Tile View" }).click();

  const bar = page.locator("[data-part=canvas-toolbar]");
  const design = bar.getByRole("combobox", { name: "Designed lists" });
  const viewTypes = page.locator("[data-view-type-switcher]");
  await expect(viewTypes.getByRole("button").nth(5)).toHaveAccessibleName("Tile View");
  await expect(viewTypes.getByRole("button").nth(5)).toHaveAttribute("aria-pressed", "true");
  await expect(bar).toHaveCSS("height", "34px");
  await expect(design).toHaveCSS("height", "26px");
  await expect(bar.getByRole("link", { name: "Edit Design" })).toBeVisible();
  const tile = page.locator("[data-prepared-list=tile] .canvas-row-sheet").first();
  await expect(tile).toHaveCSS("width", "336px");
  await expect(tile).toHaveCSS("height", "258px");

  await arrow.click();
  await waitForMotion(menu);
  await expect(menu.getByRole("menuitem", { name: "Split View" })).toBeVisible();
  await page.keyboard.press("Escape");
  await design.selectOption({ label: "Leads - Table View" });
  await expect(bar.getByRole("checkbox")).toHaveCount(0);
  await expect(viewTypes.getByRole("button").nth(5)).toHaveAccessibleName("Table View");
  await page.reload();
  await expect(viewTypes.getByRole("button").nth(5)).toHaveAccessibleName("Table View");

  await design.selectOption({ label: "Leads - Custom List View" });
  const custom = page.locator('[data-prepared-list="custom"]');
  const title = custom.locator('.canvas-field[data-field="Designation"]');
  const company = custom.locator('.canvas-field[data-field="Company"]');
  const source = custom.locator('.canvas-field[data-field="Lead_Source"]');
  await custom.evaluate((element) => {
    element.style.width = "410px";
  });
  for (const field of [title, source]) {
    const label = field.locator(".canvas-field-label").first();
    const value = field.locator(".canvas-field-value").first();
    await expect(label).toHaveCSS("white-space", "nowrap");
    const [labelBox, valueBox] = await Promise.all([label.boundingBox(), value.boundingBox()]);
    if (!labelBox || !valueBox) throw new Error("Expected a labelled field");
    expect(valueBox.x).toBeGreaterThanOrEqual(labelBox.x + labelBox.width);
  }
  const [titleBox, companyBox] = await Promise.all([
    title.first().boundingBox(),
    company.first().boundingBox(),
  ]);
  if (!titleBox || !companyBox) throw new Error("Expected a title and company");
  expect(companyBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
});
