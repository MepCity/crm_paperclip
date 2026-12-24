import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("Email templates settings screen opens without sample rows and has no console or network errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const failedResponses: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  page.on("response", (res) => {
    if (res.status() >= 400) {
      failedResponses.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const org = await createOrganization(page);

  // 1. Navigate to templates settings page
  await page.goto(`/crm/${org.slug}/settings/templates?type=email`);

  // 2. Check title and controls
  await expect(page.getByRole("heading", { name: "Templates" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Email" })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search Template" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "All Modules" })).toBeVisible();

  // 3. Check table headers
  await expect(page.getByRole("columnheader", { name: "Template Name" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Modified By" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Last Used" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Stats" })).toBeVisible();

  // 4. A new organization starts with one ready template
  await expect(page.getByRole("row", { name: /Big Deal Alert/ })).toBeVisible();

  // 5. Assert no 4xx or 5xx responses or console errors
  expect(failedResponses).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("email template create opens module, gallery, full-page editor and stores the template", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 2048, height: 1163 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/templates?type=email`);
  await page.getByRole("button", { name: "New Template" }).click();
  await expect(page.getByRole("dialog", { name: "Create Email Template" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("template-module.png") });
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Template Gallery" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Basic 6", exact: true })).toBeVisible();
  for (const name of [
    "Blank",
    "Single column",
    "Two columns",
    "Two columns with image 1",
    "Two columns with image 2",
    "Three columns",
  ])
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("template-gallery.png") });
  await page.getByRole("button", { name: "Add HTML / Plain Text" }).click();
  await page.getByRole("textbox", { name: "Template name" }).fill("Team welcome");
  await page.getByRole("textbox", { name: "Template body" }).fill("Hello team");
  await page.getByRole("button", { name: "Plain text", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Template body" })).toHaveText("Hello team");
  const toolbar = page.getByRole("toolbar", { name: "Template formatting" });
  await expect(toolbar.getByRole("button", { name: "Bold", exact: true })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Show Tips" })).toBeVisible();
  await page.getByRole("button", { name: "HTML", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Save now", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Save as draft" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("template-editor-save.png") });
  await page.getByRole("menuitem", { name: "Save now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Team welcome", exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Team welcome", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Template body" })).toHaveText("Hello team");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search Template" }).fill("nothing like it");
  await expect(page.getByText("No records to display.")).toBeVisible();
});

test("a block layout is built, moved with the keyboard and dragged, and stays after a reload", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/templates?type=email`);
  await page.getByRole("button", { name: "New Template" }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Two columns", exact: true }).click();
  await page.getByRole("textbox", { name: "Template name" }).fill("Block layout");
  const canvas = page.getByRole("region", { name: "Email layout" });
  const blocks = canvas.getByRole("group");

  await page
    .getByRole("button", { name: "Add Divider" })
    .dragTo(canvas.getByRole("group", { name: "Text, 1 of 1" }).first(), {
      targetPosition: { x: 20, y: 4 },
    });
  await expect(canvas.getByRole("group", { name: "Divider, 1 of 2" })).toBeVisible();
  await canvas.getByRole("button", { name: "Choose Image" }).click();
  await canvas.getByRole("button", { name: "Move Image", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(canvas.getByRole("group", { name: "Image, 2 of 4" })).toBeVisible();
  const order = await blocks.evaluateAll((all) => all.map((one) => one.ariaLabel));

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save now", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "Block layout", exact: true }).click();
  await expect(blocks).toHaveCount(order.length);
  expect(await blocks.evaluateAll((all) => all.map((one) => one.ariaLabel))).toEqual(order);
});
