import { createStandardManagerUser } from "@crm/core/testing";
import { signIn, signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("Calendar Booking settings page opens prerequisite dialog and Cancel closes it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const org = await createOrganization(page);

  // 1. Navigate to calendar-booking settings page
  await page.goto(`/crm/${org.slug}/settings/calendar-booking`);

  // 2. Check dialog elements: heading, message, buttons
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("heading", { name: "Business Hours Not Configured" })).toBeVisible();
  await expect(
    page.getByText("Calendar booking needs your organization's business hours."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Configure Business Hours" })).toBeVisible();

  const cancelButton = page.getByRole("button", { name: "Cancel" });
  await expect(cancelButton).toBeVisible();

  // 3. Click Cancel -> closes dialog and leaves empty content area
  await cancelButton.click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Business Hours Not Configured" })).toHaveCount(0);
});

test("business hours and holidays reach the calendar of a restricted member", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const settings = `/crm/${org.slug}/settings`;
  await page.goto(`${settings}/calendar-booking`);
  await page.getByRole("button", { name: "Configure Business Hours" }).click();
  await expect(page).toHaveURL(`${settings}/business-hours`);
  await page.getByRole("button", { name: "Configure Business Hours" }).click();
  await page.getByLabel("Week starts on").selectOption("3");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saturday, Sunday")).toBeVisible();
  await page.getByRole("tab", { name: "Holidays" }).click();
  await page.getByRole("button", { name: "Create Holiday List" }).click();
  await page.getByRole("textbox", { name: "List Name" }).fill("Offices");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Add holiday" }).click();
  await page.getByRole("textbox", { name: "Date" }).fill("24.12.2026");
  await page.getByRole("textbox", { name: "Holiday" }).fill("Winter Day");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("cell", { name: "Winter Day", exact: true })).toBeVisible();
  await page.goto(`${settings}/calendar-booking`);
  await expect(page.getByText(/booking pages are not available/)).toBeVisible();

  const member = await createStandardManagerUser(org.slug);
  const context = await browser.newContext();
  const user = await context.newPage();
  try {
    await signIn(user, member);
    await user.goto(`/crm/${org.slug}/calendar?view=week&date=2026-12-24`);
    await expect(user.getByText(/Winter Day/)).toBeVisible();
    await expect(user.getByRole("button", { name: /^Open day/ }).first()).toHaveAttribute(
      "aria-label",
      "Open day 2026-12-23",
    );
    // The company's own pages stay closed, and the settings home says so.
    const denied = await user.goto(`${settings}/business-hours`);
    expect(denied?.status()).toBe(404);
    await user.goto(settings);
    const home = user.locator("#main-content");
    await expect(home.getByRole("link", { name: "Personal Settings" })).toBeVisible();
    await expect(home.getByRole("link", { name: "Company Settings" })).toHaveCount(0);
    await expect(
      home.getByTitle("Your profile does not allow opening this page.").first(),
    ).toBeVisible();
    // Personal settings are theirs to change.
    await user.goto(`${settings}/personal-settings`);
    await user.getByRole("button", { name: "Add New Signature" }).click();
    await user.getByRole("textbox", { name: "Signature name" }).fill("Mine");
    await user.getByRole("textbox", { name: "Signature body" }).fill("Member");
    await user.getByRole("button", { name: "Save", exact: true }).click();
    await expect(user.getByRole("button", { name: "Edit signature Mine" })).toBeVisible();
  } finally {
    await context.close();
  }
});
