import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

test("admin customizes layout, reorders fields and sections, catches unreachable required field, and preserves draft on conflict", async ({
  page,
  pageErrors,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);

  await page.goto(`/crm/${org.slug}/settings/modules/Leads/layouts`);
  await expect(page.getByRole("heading", { name: "Leads" })).toBeVisible();

  // 1. Open Layout Editor
  await page.getByRole("button", { name: "Customize Layout" }).click();
  await expect(page.getByRole("heading", { name: "Create Lead" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();

  // 2. Section reordering and manipulation: Add a new section
  await page.getByRole("button", { name: "New Section" }).click();
  await page.getByRole("textbox", { name: "Section Name New Section" }).fill("Custom Info");
  await page.getByRole("button", { name: "Settings for Custom Info" }).click();
  await page.getByRole("button", { name: "Move section Custom Info up" }).click();
  await expect(page.getByLabel("Section Name Custom Info")).toBeVisible();

  // 3. Move field within section and columns
  const actions = (name: string) =>
    page.getByRole("button", { name: `Actions for ${name}`, exact: true });
  await actions("First Name").click();
  await page.getByRole("button", { name: "Move First Name down" }).click();
  await actions("First Name").click();
  await expect(page.getByRole("button", { name: "Move First Name up" })).toBeEnabled();

  // 4. Hide optional field
  await page.keyboard.press("Escape");
  await actions("Email").click();
  await page.getByRole("button", { name: "Remove Field", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Add Email to layout", exact: true }),
  ).toBeVisible();

  // 5. Hide required field (Last Name) -> verify server rejects unreachable required field
  await actions("Last Name").click();
  await page.getByRole("button", { name: "Remove Field", exact: true }).click();
  await expect(page.getByRole("button", { name: "Add Last Name to layout" })).toBeVisible();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  const alert = page.locator('[data-layout-editor] header + [role="alert"]');
  await expect(
    page.getByText("A required field has to be in a section of the layout.", { exact: true }),
  ).toBeVisible();

  // Verify draft is preserved (Last Name still in Available Fields, Custom Info still present)
  await expect(page.getByLabel("Section Name Custom Info")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Last Name to layout" })).toBeVisible();

  // Add Last Name back to layout
  await page.getByRole("button", { name: "Add Last Name to layout" }).click();

  // 6. Test conflict preservation
  const origin = new URL(page.url()).origin;
  const read = await page.request.get("/crm/v2.1/settings/layouts?module=Leads", {
    headers: { "X-CRM-ORG": org.slug },
  });
  const { revision } = await read.json();
  const bump = await page.request.patch("/crm/v2.2/settings/modules/Leads", {
    headers: { "X-CRM-ORG": org.slug, Origin: origin },
    data: {
      expectedRevision: revision,
      command: { type: "module.patch", properties: { pluralLabel: "Prospects" } },
    },
  });
  expect(bump.ok()).toBe(true);

  // Attempt save with stale revision
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(alert).toContainText("The layout changed since this page loaded");

  // The draft is kept, and saves on the refreshed definition.
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByLabel("Section Name Custom Info")).toBeVisible();
  await actions("Phone").click();
  await page.getByLabel("Section of Phone", { exact: true }).selectOption({ label: "Custom Info" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Layout saved")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Customize Layout" }).click();
  await actions("Phone").click();
  await expect(
    page.getByLabel("Section of Phone", { exact: true }).locator("option:checked"),
  ).toHaveText("Custom Info");

  ignoreFailedResponses(pageErrors, [400, 409]);
});
