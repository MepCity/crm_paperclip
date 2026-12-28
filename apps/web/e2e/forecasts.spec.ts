import { DEFAULT_ORGANIZATION_TIME_ZONE, zonedDay } from "@crm/core/format";
import { signUpNewUser } from "./support/auth";
import { waitForMotion } from "./support/geometry";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, test } from "./support/test";

test("a forecast is configured, gets a target and counts a won deal", async ({ page }) => {
  await signUpNewUser(page);
  const { slug } = await createOrganization(page);
  await page.goto(`/crm/${slug}/tab/Forecasts`);
  const intro = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Forecast Your Sales" }) });
  const title = intro.getByRole("heading", { name: "Forecast Your Sales" });
  await expect(title).toHaveCSS("font-size", "20px");
  await expect(intro.getByRole("listitem")).toHaveCount(3);
  await expect(intro.locator("li svg").first()).toHaveCSS("width", "150px");
  await page.getByRole("button", { name: "Configure Now" }).click();
  const dialog = page.getByRole("dialog", { name: "Forecast Configuration" });
  await expect(dialog).toBeVisible();
  await waitForMotion(dialog);
  // The native checkbox is visually hidden. Its visible label is the pointer target.
  await dialog.getByText("Deal Revenue", { exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "Deal Revenue" })).toBeChecked();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("link", { name: "Create Forecast" }).click();
  await page.getByRole("textbox", { name: "Forecast Name" }).fill("Sales");
  await page.getByRole("textbox", { name: "Target of Company" }).fill("2000");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const company = page.getByRole("row", { name: /^Company/ });
  await expect(company).toContainText("0%");

  const account = await createRecord(page, slug, "Accounts", { Account_Name: "Steel" });
  await createRecord(page, slug, "Deals", {
    Deal_Name: "Won",
    Account_Name: { id: account },
    Stage: "Closed Won",
    Closing_Date: zonedDay(new Date(), DEFAULT_ORGANIZATION_TIME_ZONE),
    Amount: 500,
  });
  await page.reload();
  await expect(company).toContainText("25%");

  await page.getByRole("main").getByRole("link", { name: "Forecasts", exact: true }).click();
  const type = page
    .locator("select")
    .filter({ has: page.locator("option").filter({ hasText: "All types" }) });
  await expect(type).toHaveCSS("height", "32px");
  await expect(type).toHaveCSS("border-radius", "4px");
  await expect(type).toHaveCSS("font-size", "14px");
  await type.focus();
  await expect(type).toBeFocused();
  const baseSelect = await page.evaluate(() => CSS.supports("appearance", "base-select"));
  await expect(type).toHaveCSS("appearance", baseSelect ? "base-select" : "none");
  if (baseSelect) {
    await page.keyboard.press("Space");
    await expect.poll(() => type.evaluate((element) => element.matches(":open"))).toBe(true);
    const picker = await type.evaluate((element) => {
      const style = getComputedStyle(element, "::picker(select)");
      return { maxHeight: style.maxHeight, padding: style.padding };
    });
    expect(picker).toEqual({ maxHeight: "300px", padding: "4px" });
    const chosen = type.locator("option:checked");
    await expect(chosen).toHaveCSS("border-radius", "6px");
    await expect(chosen).toHaveCSS("height", "32px");
    expect(
      await chosen.evaluate((option) => getComputedStyle(option, "::checkmark").content),
    ).toContain("✓");
    await page.keyboard.press("Escape");
    await expect(type).toBeFocused();
  }
});
