import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("builds a new module with six field types and saves a record through the resulting form", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/settings/modules/create`);
  await page.getByRole("textbox", { name: "Plural Name" }).fill("Inspections");
  await page.getByRole("textbox", { name: "Singular Name" }).fill("Inspection");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const editor = page.locator("[data-layout-editor]");
  await expect(
    editor.getByRole("heading", { name: "Create Inspection", exact: true }),
  ).toBeVisible();
  await expect(editor.getByRole("button", { name: "Standard", exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  const requests: string[] = [];
  page.on("request", (request) => {
    if (
      (request.method() === "POST" ||
        request.method() === "PATCH" ||
        request.method() === "DELETE") &&
      /\/settings\/(layouts|fields)\b/.test(request.url())
    )
      requests.push(request.postData() ?? "");
  });

  await editor
    .getByRole("button", { name: "New Section" })
    .dragTo(editor.locator("[data-section-drop]").last());
  await editor.getByRole("textbox", { name: "Section Name New Section" }).fill("Measurements");
  const measurements = editor.locator("[data-section]").filter({
    has: page.getByRole("textbox", { name: "Section Name Measurements", exact: true }),
  });
  const fields = [
    ["text", "Equipment Code"],
    ["textarea", "Inspection Notes"],
    ["email", "Contact Email"],
    ["phone", "Contact Phone"],
    ["integer", "Reading"],
    ["picklist", "Condition"],
  ] as const;
  for (const [index, [kind, label]] of fields.entries()) {
    const column = measurements.locator(`[data-column="${index % 2}"]`);
    await editor.locator(`[data-field-kind="${kind}"]`).dragTo(column.locator("[data-column-end]"));
    if (kind === "picklist") {
      const dialog = page.getByRole("dialog", { name: "New Custom Field" });
      await dialog.getByRole("textbox", { name: "Field label", exact: true }).fill(label);
      await dialog.getByRole("textbox", { name: "Option 1", exact: true }).fill("Ready");
      await dialog.getByRole("textbox", { name: "Option 2", exact: true }).fill("Service");
      await dialog.getByRole("button", { name: "Done", exact: true }).click();
    } else {
      await column.locator('[data-field-id] input[value=""]').fill(label);
    }
  }
  // The column, the section body and the palette accept real mouse drops.
  const equipment = measurements.locator("[data-field-id]").filter({
    has: page.locator('input[value="Equipment Code"]'),
  });
  const right = measurements.locator('[data-column="1"]');
  await equipment.locator("[data-field-handle]").dragTo(right.locator("[data-column-end]"));
  await expect(right.locator('input[value="Equipment Code"]')).toBeVisible();
  await editor
    .getByRole("button", { name: "Move section Measurements", exact: true })
    .dragTo(editor.locator("[data-section]").nth(1), { targetPosition: { x: 12, y: 12 } });
  await expect(
    editor.locator("[data-section]").nth(1).getByLabel("Section Name Measurements"),
  ).toBeVisible();

  const nameField = editor.locator('[data-field-id="field:Name"]');
  const unused = editor.getByRole("button", { name: "Add Inspection Name to layout", exact: true });
  await nameField
    .locator("[data-field-handle]")
    .dragTo(editor.locator("[data-unused-fields]").locator("summary"));
  await expect(unused).toBeVisible();
  await unused.dragTo(measurements.locator('[data-column="0"] [data-column-end]'));
  await expect(measurements.locator('[data-field-id="field:Name"]')).toBeVisible();

  expect(requests).toEqual([]);
  await editor.getByRole("button", { name: "Save and Close", exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(requests).toHaveLength(1);
  expect(JSON.parse(requests[0] ?? "{}")).toMatchObject({ command: { type: "layout.save" } });

  await page.goto(`/crm/${slug}`);
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Inspections", exact: true })
    .click();
  await page.getByRole("link", { name: "Create Inspection", exact: true }).click();
  const record = {
    "Inspection Name": "Workshop Review",
    "Equipment Code": "QC-43",
    "Inspection Notes": "Calibration checked",
    "Contact Email": "inspection@example.test",
    "Contact Phone": "5550102",
    Reading: "72",
  };
  for (const [label, value] of Object.entries(record))
    await page.getByRole("textbox", { name: label, exact: true }).fill(value);
  await page.locator("#record-form-Condition").click();
  await page.getByRole("option", { name: "Ready", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: record["Inspection Name"], exact: true }).first(),
  ).toBeVisible();
  const details = page.locator("#main-content").last();
  for (const value of [...Object.values(record), "Ready"])
    await expect(details).toContainText(value);
});
