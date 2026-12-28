import { createStandardManagerUser } from "@crm/core/testing";
import type { Page } from "@playwright/test";
import { signIn, signUpNewUser } from "./support/auth";
import { untilTakenOver } from "./support/hydration";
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

  // 3. Click Cancel -> closes dialog and leaves the booking lists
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
  await expect(page.getByRole("heading", { name: "Booking Form Insights" })).toBeVisible();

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

test("a public meeting can be booked, rescheduled and cancelled, with a competing claim refused", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const root = `/crm/${org.slug}`;
  await page.goto(`${root}/settings/business-hours`);
  await page.getByRole("button", { name: "Configure Business Hours" }).click();
  const saveHours = page.getByRole("button", { name: "Save", exact: true });
  await saveHours.click();
  await expect(saveHours).toHaveCount(0);

  await page.goto(`${root}/settings/booking`);
  const meetings = page.getByRole("tab", { name: "Meetings", exact: true });
  await meetings.click();
  await expect(meetings).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Create Calendar Booking" }).click();
  await page.getByRole("menuitem", { name: "Team Booking" }).click();
  await page.getByRole("textbox", { name: "Booking Form Name" }).fill("Public consultation");
  // The page keeps what a person chooses before its code has come, not what a script chooses.
  const place = page.getByLabel("Meeting Place");
  await untilTakenOver(place);
  await place.selectOption("Online");
  await page.getByRole("group", { name: "Host Information" }).getByRole("checkbox").first().check();
  await page.getByLabel("Minimum Notice Minutes").selectOption("hours");
  await page.getByLabel("Minimum Notice", { exact: true }).fill("1");
  // The sample activities of a new organization fill the first days.
  await page.getByLabel("How Far Ahead People Can Book (Days)").fill("60");
  await page.getByRole("checkbox", { name: "Allow the Booker to Reschedule" }).check();
  await page.getByRole("checkbox", { name: "Allow the Booker to Cancel" }).check();
  await page
    .getByRole("spinbutton", {
      name: "Allow the Booker to Reschedule No Later Than This Long Before the Start",
      exact: true,
    })
    .fill("0");
  await page
    .getByRole("spinbutton", {
      name: "Allow the Booker to Cancel No Later Than This Long Before the Start",
      exact: true,
    })
    .fill("0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Public consultation" }).click();
  await page.getByRole("menuitem", { name: "Add to Website" }).click();
  const code = await page.getByRole("textbox", { name: "Embed Code" }).inputValue();
  const href = /href="([^"?]+)/.exec(code)?.[1];
  if (!href) throw new Error("Expected a public booking link");

  const context = await browser.newContext({ locale: "en-US", timezoneId: "Europe/Istanbul" });
  try {
    const visitor = await context.newPage();
    const competitor = await context.newPage();
    for (const [index, client] of [visitor, competitor].entries()) {
      await client.goto(href);
      const host = client.getByLabel("Host Information");
      await untilTakenOver(host);
      await host.selectOption({ index: 1 });
      await client.getByRole("button", { name: "Continue" }).click();
      await chooseTime(client);
      await client.getByRole("button", { name: "Continue" }).click();
      await client
        .getByRole("textbox", { name: "Name", exact: true })
        .fill(index ? "Competing visitor" : "Booking visitor");
      await client
        .getByRole("textbox", { name: "Email", exact: true })
        .fill(`visitor-${index}@example.test`);
      await client.getByRole("button", { name: "Continue" }).click();
    }
    const bookingResponse = visitor.waitForResponse(
      (response) =>
        response.url().includes("/api/public/calendar-booking/") &&
        response.request().postDataJSON().action === "book",
    );
    await visitor.getByRole("button", { name: "Confirm Booking" }).click();
    const booked = await (await bookingResponse).json();
    await expect(visitor.getByRole("heading", { name: "Booking Confirmed" })).toBeVisible();
    const calendarDay = (start: string) =>
      new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" }).format(new Date(start));
    await page.goto(`${root}/calendar?view=day&date=${calendarDay(booked.confirmation.start)}`);
    await expect(page.getByText("Booking visitor", { exact: true })).toBeVisible();

    await competitor.getByRole("button", { name: "Confirm Booking" }).click();
    await expect(competitor.getByRole("alert").first()).toContainText(
      "This time is no longer available",
    );

    const managementHref = await visitor
      .getByRole("link", { name: "Manage Booking" })
      .getAttribute("href");
    if (!managementHref?.includes("#manage=")) throw new Error("Expected a management link");
    await visitor.goto(new URL(managementHref, href).href);
    await visitor.getByRole("button", { name: "Reschedule", exact: true }).click();
    await chooseTime(visitor, booked.confirmation.start);
    await visitor.getByRole("button", { name: "Continue" }).click();
    const moveResponse = visitor.waitForResponse(
      (response) =>
        response.url().includes("/api/public/calendar-booking/") &&
        response.request().postDataJSON().action === "move",
    );
    await visitor.getByRole("button", { name: "Confirm New Time" }).click();
    await expect(visitor.getByRole("heading", { name: "Booking Rescheduled" })).toBeVisible();
    const moved = await (await moveResponse).json();
    expect(moved.confirmation.start).not.toBe(booked.confirmation.start);
    await page.goto(`${root}/calendar?view=day&date=${calendarDay(moved.confirmation.start)}`);
    await expect(page.getByText("Booking visitor", { exact: true })).toBeVisible();
    await visitor.getByRole("link", { name: "Manage Booking" }).click();
    await visitor.getByRole("button", { name: "Cancel Booking", exact: true }).click();
    await visitor.getByRole("alertdialog").getByRole("button", { name: "Cancel Booking" }).click();
    await expect(visitor.getByRole("heading", { name: "Booking Cancelled" })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Booking visitor", { exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

async function chooseTime(page: Page, except?: string) {
  const grid = page.getByRole("grid");
  const cells = grid.locator(
    '[role="button"]:not([data-disabled]):not([data-unavailable]):not([data-outside-month])',
  );
  // The month has been read: it offers a day, or says that it has none.
  await expect(
    cells.first().or(page.getByText("No times are available this month.", { exact: true })),
  ).toBeVisible();
  if ((await cells.count()) === 0) await page.getByRole("button", { name: "Next Month" }).click();
  await cells.first().click();
  const radios = page.getByRole("radio");
  await expect(radios.first()).toBeVisible();
  for (const radio of await radios.all()) {
    if ((await radio.inputValue()) !== except) {
      await radio.check();
      return;
    }
  }
  throw new Error("Expected another available time");
}
