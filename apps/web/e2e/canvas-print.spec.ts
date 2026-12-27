import { signUpNewUser } from "./support/auth";
import { LEADS_MODULE, moduleListDefaultPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("chooses an active print design for the selected records", async ({ page }) => {
  await page.setViewportSize({ width: 1450, height: 900 });
  await page.addInitScript(() => {
    window.print = () => document.documentElement.setAttribute("data-printed", "true");
  });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/canvas?tab=print`);
  await page.getByRole("button", { name: "Create Print View" }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Module Name" })
    .selectOption(LEADS_MODULE);
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Use Blank" }).click();
  await page.getByRole("combobox", { name: "Paper" }).selectOption("letter");
  await page.getByRole("combobox", { name: "Orientation" }).selectOption("landscape");
  await page.locator(".ce-left").getByRole("button", { name: "Company", exact: true }).click();
  await page.getByRole("textbox", { name: "Name of the design" }).fill("Company sheet");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Design saved", { exact: true })).toBeAttached();

  await page.goto(moduleListDefaultPath(org.slug, LEADS_MODULE));
  const rows = page.locator("table tbody tr");
  await rows.nth(0).getByRole("checkbox").press("Space");
  await rows.nth(1).getByRole("checkbox").press("Space");
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Print Using Canvas" }).click();
  const print = page.locator('[data-print-kind="canvas"]');
  await expect(print.getByRole("article")).toHaveCount(2);
  await expect
    .poll(() => print.locator("style[media=print]").evaluate((style) => style.outerHTML))
    .toContain("size: letter landscape");
  await print.getByRole("button", { name: "Print", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-printed", "true");
  await page.getByRole("combobox", { name: "Print View" }).selectOption({ label: "Standard" });
  await expect(page.locator('[data-print-kind="list"] tbody tr')).toHaveCount(2);

  await page.goto(moduleListDefaultPath(org.slug, LEADS_MODULE));
  await page.locator("table tbody tr").first().getByRole("link").first().click();
  await page.getByRole("button", { name: "More Options", exact: true }).click();
  const opened = page.context().waitForEvent("page");
  await page.getByRole("menuitem", { name: "Print Preview" }).click();
  const preview = await opened;
  const chooser = preview.getByRole("combobox", { name: "Select a Template Category" });
  await chooser.selectOption({ label: "Company sheet" });
  await expect(preview.locator('[data-print-kind="canvas"]').getByRole("article")).toHaveCount(1);
  await expect(chooser).toBeFocused();
  await chooser.selectOption({ label: "Default Print Template" });
  await expect(preview.locator('[data-print-kind="record"]')).toBeVisible();
  await preview.close();
});
