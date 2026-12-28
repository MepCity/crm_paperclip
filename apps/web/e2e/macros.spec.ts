import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a macro is made on a record and run from the list with a result per record", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  const ids: string[] = [];
  for (const name of ["Macro One", "Macro Two"])
    ids.push(await createRecord(page, slug, "Leads", { Last_Name: name, Company: "Example" }));

  // On a record without macros there is one thing to do: make the first.
  await page.goto(`/crm/${slug}/tab/Leads/${ids[0]}`);
  const openSubmenu = async (button: string) => {
    await page.getByRole("button", { name: button, exact: true }).last().click();
    await page.getByRole("menuitem", { name: "Run Macro" }).click();
    return page.getByRole("menu", { name: "Run Macro" });
  };
  const first = await openSubmenu("More Options");
  await expect(first.getByRole("menuitem")).toHaveText(["Create Macro"]);
  await first.getByRole("menuitem", { name: "Create Macro" }).click();
  await expect(page).toHaveURL(`/crm/${slug}/settings/macro/create?module=Leads`);
  const form = page.getByRole("region", { name: "Create Macro" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Welcome call");
  await form.getByRole("button", { name: "Configure" }).click();
  const task = page.getByRole("dialog", { name: "Create Task" });
  await expect(task.getByRole("textbox", { name: "Due date: amount" })).toHaveValue("2");
  await task.getByRole("textbox", { name: "Subject" }).fill("Call $" + "{Last_Name}");
  await task.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    form.getByRole("row", { name: /^Call .*2 days after the macro is run/ }),
  ).toBeVisible();
  await form.getByText("Allow other users to use this macro.").click();
  await form.getByRole("button", { name: "Create", exact: true }).click();

  // The page of the macros leads back to the record.
  const mine = page.getByRole("region", { name: "Created by me" });
  await expect(mine.getByRole("link", { name: "Welcome call" })).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("link", { name: "Back to Macro One", exact: true })
    .click();
  await expect(page).toHaveURL(`/crm/${slug}/tab/Leads/${ids[0]}`);
  const filled = await openSubmenu("More Options");
  await expect(filled.getByRole("menuitem")).toHaveText([
    "Welcome call",
    "Create Macro",
    "Manage Macros",
  ]);
  await filled.getByRole("menuitem", { name: "Welcome call" }).click();
  const review = page.getByRole("dialog", { name: "Welcome call" });
  await expect(review.getByText("Records it runs on: 1")).toBeVisible();
  await review.getByRole("button", { name: "Run", exact: true }).click();
  const result = page.getByRole("dialog", { name: "Macro Run" });
  await expect(result.getByText("Welcome call: Finished")).toBeVisible({ timeout: 30_000 });
  await expect(result.getByRole("row", { name: /Macro One.*Add Task: Done/ })).toBeVisible();
  await result.getByRole("button", { name: "Close", exact: true }).last().click();

  await page.goto(`/crm/${slug}/tab/Leads/list`);
  for (const name of ["Macro One", "Macro Two"])
    await page.getByRole("row", { name }).getByRole("checkbox").check({ force: true });
  await page.locator("[data-selection-bar]").getByRole("button", { name: "Actions" }).click();
  await page.getByRole("menuitem", { name: "Run Macro" }).click();
  await page.getByRole("menuitem", { name: "Welcome call" }).click();
  await expect(review.getByText("Records it runs on: 2")).toBeVisible();
  await review.getByRole("button", { name: "Run", exact: true }).click();
  await expect(result.getByText("Records done: 2 of 2.")).toBeVisible({ timeout: 30_000 });

  // The results stay on the page of the macros, also without the macro.
  await page.goto(`/crm/${slug}/settings/macro?module=Leads`);
  await mine.getByRole("link", { name: "Welcome call" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("region", { name: "Edit Macro" });
  await edit.getByRole("textbox", { name: "Description" }).fill("Says hello");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  const view = page.getByRole("region", { name: "View Macro" });
  await expect(view.getByText("Says hello")).toBeVisible();
  await view.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Yes, Delete It" }).click();
  await expect(page).toHaveURL(`/crm/${slug}/settings/macro?module=Leads`);
  await expect(mine).toHaveCount(0);
  await page.getByRole("button", { name: /^Welcome call.*records: 2 Finished/ }).click();
  await expect(result.getByRole("row", { name: /Macro Two.*Add Task: Done/ })).toBeVisible();

  await page.goto(`/crm/${slug}/tab/Tasks/list`);
  await expect(page.getByRole("link", { name: "Call Macro One" })).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Call Macro Two" })).toHaveCount(1);
});
