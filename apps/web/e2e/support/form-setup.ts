import type { Page } from "@playwright/test";
import { expect } from "./test";

/** The setup controls around an open form lead to the settings pages of its module. */
export async function expectFormSetupControls(page: Page, module: string) {
  const url = page.url();
  const control = (name: string) => page.getByRole("button", { name, exact: true });
  // Forms have no second view to choose yet.
  await control("Standard View").click({ force: true });
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("dialog")).toHaveCount(0);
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
