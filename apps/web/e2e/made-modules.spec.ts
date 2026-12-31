import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a made module gets into the menu, keeps records and leaves the menu when hidden", async ({
  page,
}) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/settings/modules/create`);
  await page.getByRole("textbox", { name: "Plural Name" }).fill("Machines");
  await page.getByRole("textbox", { name: "Singular Name" }).fill("Machine");
  await page.getByRole("button", { name: "Save and Close" }).click();
  await expect(page.getByRole("cell", { name: "Machines", exact: true }).first()).toBeVisible();

  await page.goto(`/crm/${slug}`);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Machines", exact: true }).click();
  await page.getByRole("link", { name: "Create Machine", exact: true }).click();
  await page.getByRole("textbox", { name: "Machine Name", exact: true }).fill("Drill");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Drill" }).first()).toBeVisible();
  const details = page.getByRole("region", { name: "Details card" });
  await expect(details.getByText("Created By", { exact: true })).toBeVisible();
  for (const label of ["Created Time", "Modified Time", "Last Activity Time", "Tag", "Record Id"])
    await expect(details.getByText(label, { exact: true })).toHaveCount(0);
  await nav.getByRole("link", { name: "Machines", exact: true }).click();
  await expect(page.getByRole("row", { name: /Drill/ })).toBeVisible();

  const [module] = page.url().match(/CustomModule\d+/) ?? [];
  const hidden = await page.request.put("/crm/v2.2/settings/modules", {
    headers: { "X-CRM-ORG": slug, Origin: new URL(page.url()).origin },
    data: { modules: [{ api_name: module, visible: false }] },
  });
  expect(hidden.ok(), await hidden.text()).toBe(true);
  await page.goto(`/crm/${slug}`);
  await expect(nav.getByRole("link", { name: "Vendors", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Machines", exact: true })).toHaveCount(0);
});
