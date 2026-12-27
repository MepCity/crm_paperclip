import type { Locator } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test.use({ viewport: { width: 1485, height: 812 }, reducedMotion: "reduce" });

async function bounds(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error(`Element has no visible bounds: ${locator}`);
  return rect;
}

test("settings start pages use the measured desktop widths and card edges", async ({ page }) => {
  test.setTimeout(120_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  const card = page.locator(".settings-card");

  await page.goto(`${settings}/trusted-domain`);
  const domains = card.getByRole("region", { name: "Trusted Domain" });
  await expect(domains.getByRole("heading")).toHaveCSS("font-size", "20px");
  await expect(domains.locator('svg[width="460"]')).toHaveCSS("width", "460px");

  await page.goto(`${settings}/data-model`);
  await expect(card.locator('svg[width="330"]')).toHaveCSS("width", "330px");

  await page.goto(`${settings}/teamspace`);
  const teamspace = card.getByRole("listitem").filter({ hasText: "CRM Teamspace" });
  await expect(teamspace).toHaveCSS("width", "340px");
  await expect(teamspace).toHaveCSS("border-radius", "8px");
  await expect(teamspace.locator('span[aria-hidden="true"]').first()).toHaveCSS("width", "54px");

  await page.goto(`${settings}/queries`);
  const queryTabs = card.getByRole("navigation", { name: "Queries" });
  await expect(queryTabs).toHaveCSS("min-height", "42px");
  expect((await bounds(queryTabs)).y - (await bounds(card)).y).toBe(1);

  await page.goto(`${settings}/import-history`);
  const tabs = card.getByRole("tablist");
  await expect(tabs.getByRole("tab", { name: "Import", exact: true })).toBeVisible();
  expect((await bounds(tabs)).y - (await bounds(card)).y).toBe(1);
  const tile = card.getByRole("button", { name: "Other CRM" }).locator("span");
  await expect(tile).toHaveCSS("width", "100px");
  await expect(tile).toHaveCSS("height", "100px");
  await expect(tile).toHaveCSS("border-radius", "8px");

  await page.goto(`${settings}/support-access`);
  await expect(card.getByLabel("Select duration")).toHaveCSS("width", "380px");
  await expect(card.getByRole("button", { name: "Save" })).toBeDisabled();
  const footer = await bounds(card.locator("footer"));
  const frame = await bounds(card);
  expect(footer.y + footer.height).toBeCloseTo(frame.y + frame.height - 1);

  await page.setViewportSize({ width: 390, height: 812 });
  const field = await bounds(card.getByLabel("Select duration"));
  const mobileFrame = await bounds(card);
  expect(field.x + field.width).toBeLessThanOrEqual(mobileFrame.x + mobileFrame.width);
});
