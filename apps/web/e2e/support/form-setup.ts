import type { Page } from "@playwright/test";
import { expectNoA11yViolations } from "./a11y";
import { expect } from "./test";

/** The setup controls around an open form lead to the settings pages of its module. */
export async function expectFormSetupControls(page: Page, module: string) {
  const url = page.url();
  const control = (name: string) => page.getByRole("button", { name, exact: true });
  await expectNoA11yViolations(page, {
    include: [
      ".record-form-edit-page-layout",
      ".record-form-client-script-tab",
      "[data-record-form-inventory-footer]",
    ],
  });
  await control("Standard View").click();
  const views = page.getByRole("menuitemradio");
  await expect(views).toHaveText(["Standard View"]);
  await expect(views).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(url);
  for (const [name, path] of [
    ["Edit Page Layout", `/settings/modules/${module}/layouts`],
    ["Client Script", "/settings/client-script"],
    ["Create a custom form page", "/settings/canvas/"],
  ] as const) {
    await control(name).click();
    await expect(page).toHaveURL((at) => at.pathname.includes(path));
    await page.goto(url);
    await expect(control(name)).toBeVisible();
  }
}
