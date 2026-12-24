import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a project is planned, moved by keyboard, saved as a template and made again", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  // The entry introduces projects until an administrator starts using them.
  await page.goto(`/crm/${org.slug}`);
  const entry = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Projects", exact: true });
  await entry.click();
  await expect(
    page.getByRole("heading", { name: "Unified Sales and Project Management" }),
  ).toBeVisible();
  await expectNoA11yViolations(page);
  await page.getByRole("button", { name: "Get Started" }).click();
  await expect(page.getByRole("button", { name: "Don't show this tab again." })).toHaveCount(0);
  await page.goto(moduleListDefaultPath(org.slug, "Projects"));
  await page.getByRole("link", { name: "Create Project", exact: true }).click();
  await page.getByRole("textbox", { name: "Project Name" }).fill("Bridge");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bridge" })).toBeVisible();

  const plan = page.locator("#related-list-project-plan");
  const task = page.getByRole("dialog", { name: "New Task" });
  await plan.getByRole("button", { name: "List", exact: true }).click();
  await plan.getByRole("button", { name: "New Task", exact: true }).click();
  await task.getByRole("textbox", { name: "Subject" }).fill("Survey");
  await task.getByRole("textbox", { name: "Start Date" }).fill("04.01.2027");
  await task.getByRole("textbox", { name: "Due Date" }).fill("06.01.2027");
  await task.getByRole("button", { name: "Save" }).click();
  await expect(plan.getByRole("link", { name: "Survey" })).toBeVisible();

  await plan.getByRole("button", { name: "Timeline", exact: true }).click();
  await plan.getByRole("button", { name: /^Survey, / }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(plan.getByText(/Survey is now planned for/)).toBeAttached();
  await plan.getByRole("button", { name: "List", exact: true }).click();
  await plan.getByRole("checkbox", { name: "Survey is completed" }).click();
  await expect(plan.getByText("1 of 1 completed")).toBeVisible();

  await page.getByRole("button", { name: "Save as Template" }).click();
  await page
    .getByRole("dialog", { name: "Save as Template" })
    .getByRole("button", { name: "Save" })
    .click();
  await expect(page.getByText("The template is saved.")).toBeVisible();

  await page.goto(moduleListDefaultPath(org.slug, "Projects"));
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Project from Template" }).click();
  const create = page.getByRole("dialog", { name: "Create Project" });
  await create.getByRole("textbox", { name: "Project Name" }).fill("Second bridge");
  await create.getByRole("button", { name: /^Template/ }).click();
  await page.getByRole("option", { name: "Bridge", exact: true }).click();
  await create.getByRole("textbox", { name: "Start Date" }).fill("01.03.2027");
  await create.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Second bridge" })).toBeVisible();
  await expect(page.locator("#related-list-project-plan").getByText("Survey")).toBeVisible();
});
