import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a blueprint takes a new lead in, asks for its fields and moves it on", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/settings/blueprint`);
  const active = page
    .getByRole("row", { name: /Lead nurturing process/ })
    .getByRole("switch")
    .first();
  await active.press("Space");
  await expect(active).toBeChecked();

  const id = await createRecord(page, slug, "Leads", { Last_Name: "Kaya", Company: "Steel" });
  await page.goto(`/crm/${slug}/tab/Leads/${id}`);
  await page.getByRole("button", { name: "Gather details", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Gather details" });
  await form.getByRole("textbox", { name: "Email" }).fill("kaya@example.test");
  await form.getByRole("textbox", { name: "Phone" }).fill("5550100");
  await form.getByRole("textbox", { name: "City" }).fill("Ankara");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  // The transitions of the next state, also after a reload.
  await expect(page.getByRole("button", { name: "No answer", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Establish contact", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gather details", exact: true })).toHaveCount(0);
});
