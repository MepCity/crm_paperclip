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
  const create = page.getByRole("region", { name: "New Custom View" });
  await expect(page).toHaveURL(/custom-views\/create$/);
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
  await create.getByText("Lock this View", { exact: true }).click();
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
    // It is locked: its columns are the same for everybody.
    await colleague.getByRole("button", { name: "View Settings" }).click();
    await expect(colleague.getByRole("menuitem").first()).toBeVisible();
    await expect(colleague.getByRole("menuitem", { name: "Manage Columns" })).toHaveCount(0);
  } finally {
    await context.close();
  }

  await command("Team contacts", "Edit");
  const edit = page.getByRole("region", { name: /^Edit Custom View/ });
  await expect(edit.getByLabel("Value 1")).toHaveValue("a");
  await edit.getByLabel("Enter Custom View Name").fill("VIP contacts");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(pill).toHaveText("VIP contacts");

  // Leaving with a change asks first; the views can stand beside the title of the page.
  await command("VIP contacts", "Edit");
  await edit.getByLabel("Enter Custom View Name").fill("Lost");
  await edit.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Yes" }).click();
  await expect(pill).toHaveText("VIP contacts");
  const kept = page.waitForResponse((response) =>
    Boolean(response.request().postData()?.includes("as_dropdown")),
  );
  await choose("Show custom views as Dropdown");
  const dropdown = page.getByRole("button", { name: "Custom views: VIP contacts" });
  await expect(dropdown).toBeVisible();
  await expect(pill).toHaveCount(0);
  expect((await kept).ok()).toBe(true);
  await page.reload();
  await dropdown.click();
  await page.getByRole("menuitem", { name: "Show custom views as Tabs" }).click();
  await expect(pill).toHaveText("VIP contacts");

  await choose("Manage Custom View");
  const manage = page.getByRole("region", { name: "Manage Custom View" });
  await expect(manage.getByRole("link", { name: "VIP contacts" })).toBeVisible();
  await manage.getByRole("button", { name: "Back" }).click();
  // However late the views are read again, the list opened next does not ask for the deleted one
  // (the fixture fails on a response that was not found).
  await page.route(/settings\/custom_views\?module=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await command("VIP contacts", "Delete View");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete View" }).click();
  await expect(page).not.toHaveURL(shared);
  await expect(pill).toHaveText("All Contacts");
  await expect(page.getByRole("table", { name: "Records" })).toBeVisible();
});
