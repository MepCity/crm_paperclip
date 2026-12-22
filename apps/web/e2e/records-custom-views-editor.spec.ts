import { createStandardManagerUser } from "@crm/core/testing";
import { signIn, signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";
import { expectTabMenu } from "./support/view-menu";

const MODULE = "Contacts";

test("a view is created, shared, used by a colleague, renamed and deleted", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const list = moduleListDefaultPath(org.slug, MODULE);
  const pill = page.locator("[data-view-pill]");
  const choose = async (item: string) => {
    await page.getByRole("button", { name: "Custom views" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const command = async (view: string, item: string) => {
    await page.getByRole("button", { name: `Options of ${view}` }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  await page.goto(list);
  await expect(page.getByRole("table", { name: "Records" })).toBeVisible({ timeout: 60_000 });

  await expectTabMenu(page, "All Contacts", ["Clone", "Close View", "Delete View"]);

  await choose("New Custom View");
  const create = page.getByRole("dialog", { name: "New Custom View" });
  await expect(create.getByRole("radio", { name: "Only me" })).toBeChecked();
  // A new view starts with the columns of the view on screen, not the first metadata fields.
  const selected = create.getByRole("list", { name: "Selected columns" }).locator("li > span");
  await expect(selected.first()).toBeVisible();
  const startColumns = await selected.allInnerTexts();
  expect(startColumns[0]).toBe("Full Name");
  expect(startColumns).toContain("Email");
  expect(startColumns).not.toContain("Mailing Address - Latitude");
  await create.getByLabel("Enter Custom View Name").fill("Team contacts");
  await create.getByRole("button", { name: /Add condition/ }).click();
  await create.getByLabel("Field 1").selectOption({ label: "Last Name" });
  await create.getByLabel("Operator 1").selectOption("contains");
  await create.getByLabel("Value 1").fill("a");
  await create.getByText("Everyone", { exact: true }).click();
  await create.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/tab/${MODULE}/custom-view/`));
  await expect(pill).toHaveText("Team contacts");
  const shared = page.url();

  const member = await createStandardManagerUser(org.slug);
  const context = await browser.newContext();
  const colleague = await context.newPage();
  try {
    await signIn(colleague, member);
    await colleague.goto(shared);
    await expect(colleague.locator("[data-view-pill]")).toHaveText("Team contacts");
    // Somebody else's view can be used and copied, not changed.
    await expectTabMenu(colleague, "Team contacts", ["Edit", "Delete View"]);
  } finally {
    await context.close();
  }

  await command("Team contacts", "Edit");
  const edit = page.getByRole("dialog");
  await expect(edit.getByLabel("Value 1")).toHaveValue("a");
  await edit.getByLabel("Enter Custom View Name").fill("VIP contacts");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(pill).toHaveText("VIP contacts");

  await command("VIP contacts", "Edit");
  await edit.getByRole("button", { name: "Delete View" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete View" }).click();
  await expect(page).not.toHaveURL(shared);
  await expect(pill).not.toHaveText("VIP contacts");
});
