import type { Page } from "@playwright/test";
import { expect } from "./test";

/** Installs an app from the app menu, as an administrator. */
export async function installApp(page: Page, name: "ABM" | "Incentives" | "PRM"): Promise<void> {
  await page.getByRole("button", { name: /^App menu:/ }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
  const question = page.getByRole("alertdialog", { name: `Install ${name}` });
  await question.getByRole("button", { name: "Install", exact: true }).click();
  await expect(question).toBeHidden({ timeout: 30_000 });
}

/** Opens the workspace of an installed app, or the CRM again. */
export async function openApp(page: Page, name: "CRM" | "ABM" | "Incentives" | "PRM") {
  await page.getByRole("button", { name: /^App menu:/ }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}
