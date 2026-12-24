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

  await page.goto(`/crm/${slug}/tab/Leads/${ids[0]}`);
  await page.getByRole("button", { name: "More Options" }).click();
  await page.getByRole("menuitem", { name: "Run Macro" }).click();
  await expect(page.getByText("There are no macros yet.")).toBeVisible();
  await page.getByRole("button", { name: "Create Macro" }).click();
  const form = page.getByRole("dialog", { name: "Create Macro" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Welcome call");
  await form.getByRole("button", { name: "Add a task" }).click();
  await form.getByRole("textbox", { name: "Subject" }).fill("Call $" + "{Last_Name}");
  await form.getByText("Allow other users to use this macro.").click();
  await form.getByRole("button", { name: "Create", exact: true }).click();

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
  await page.getByRole("button", { name: /^Welcome call.*Yours, shared/ }).click();
  await expect(review.getByText("Records it runs on: 2")).toBeVisible();
  await review.getByRole("button", { name: "Run", exact: true }).click();
  await expect(result.getByText("Records done: 2 of 2.")).toBeVisible({ timeout: 30_000 });

  await page.goto(`/crm/${slug}/tab/Tasks/list`);
  await expect(page.getByRole("link", { name: "Call Macro One" })).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Call Macro Two" })).toHaveCount(1);
});
