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
  await expect(page.getByRole("heading", { name: "Default Layout" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Layout" })).toBeVisible();

  // 2. Section reordering and manipulation: Add a new section
  await page.getByRole("button", { name: "Add Section" }).click();
  await page.getByRole("textbox", { name: "New Section Name" }).fill("Custom Info");
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  await expect(page.getByLabel("Section Name Custom Info")).toBeVisible();

  // 3. Move field within section and columns
  await page.getByRole("button", { name: "Move First Name down" }).click();
  await expect(page.getByRole("button", { name: "Move First Name up" })).toBeEnabled();

  // 4. Hide optional field
  await page.getByRole("button", { name: "Hide Email" }).click();
  await expect(page.getByRole("button", { name: "Add Email to layout" })).toBeVisible();

  // 5. Hide required field (Last Name) -> verify server rejects unreachable required field
  await page.getByRole("button", { name: "Hide Last Name" }).click();
  await expect(page.getByRole("button", { name: "Add Last Name to layout" })).toBeVisible();

  await page.getByRole("button", { name: "Save Layout" }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Required field is unreachable without a server value.");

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
  await page.getByRole("button", { name: "Save Layout" }).click();
  await expect(page.getByRole("alert")).toContainText("The layout changed since this page loaded");

  // The draft is kept, and saves on the refreshed definition.
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Section Name Custom Info")).toBeVisible();
  await page.getByLabel("Section of Phone").selectOption({ label: "Custom Info" });
  await expect(async () => {
    await page.getByRole("button", { name: "Save Layout" }).click();
    await expect(page.getByRole("status")).toContainText("Layout saved", { timeout: 2_000 });
  }).toPass();
  await page.reload();
  await page.getByRole("button", { name: "Customize Layout" }).click();
  await expect(page.getByLabel("Section of Phone").locator("option:checked")).toHaveText(
    "Custom Info",
  );

  ignoreFailedResponses(pageErrors, [400, 409]);
});
