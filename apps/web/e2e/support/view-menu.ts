import type { Page } from "@playwright/test";
import { expectWithin1 } from "./geometry";
import { expect } from "./test";

/**
 * The open view menu of a new organization, entry by entry as the reference CRM draws it: the
 * ready-made views, a line, the display switch, a line, New and Manage. Commands of a single view
 * are not here but on the tab of the open view.
 */
export async function expectViewMenu(page: Page, views: readonly string[]) {
  const menu = page.getByRole("menu", { name: "Custom views" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Public Views",
    ...views,
    "Show custom views as Dropdown",
    "New Custom View",
    "Manage Custom View",
  ]);
  await expect(menu.getByRole("separator")).toHaveCount(2);
  const heading = menu.getByRole("menuitem", { name: "Public Views" });
  await expect(heading).toHaveCSS("font-size", "13px");
  await expect(heading).toHaveCSS("height", "32px");
  const firstView = menu.getByRole("menuitem").nth(1);
  const label = firstView.getByText(views[0] ?? "", { exact: true });
  const popoverBox = await menu.locator("..").boundingBox();
  const labelBox = await label.boundingBox();
  expectWithin1((labelBox?.x ?? 0) - (popoverBox?.x ?? 0), 33);
  const viewList = firstView.locator("xpath=ancestor::*[@role='group'][1]");
  await expect(viewList).toHaveCSS("overflow-y", "auto");
  for (const name of ["Show custom views as Dropdown", "New Custom View", "Manage Custom View"]) {
    await expect(menu.getByRole("menuitem", { name })).toBeInViewport({ ratio: 1 });
  }
}

/** The commands on the tab of the open view; of a ready-made view the last three are muted. */
export async function expectTabMenu(page: Page, view: string, muted: readonly string[]) {
  await page.getByRole("button", { name: `Options of ${view}` }).click();
  const menu = page.getByRole("menu", { name: `Options of ${view}` });
  const items = ["Edit", "Pin", "Clone", "Close View", "Delete View"];
  await expect(menu.getByRole("menuitem")).toHaveText(items);
  for (const name of items) {
    const item = menu.getByRole("menuitem", { name, exact: true });
    if (muted.includes(name)) await expect(item).toBeDisabled();
    else await expect(item).toBeEnabled();
  }
  await page.keyboard.press("Escape");
}
