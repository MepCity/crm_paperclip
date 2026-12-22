import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

/** 10 March 2027 is a Wednesday; the week shown runs from Monday 8 to Sunday 14 March. */
const DAY = "2027-03-10";
const NEXT = "2027-03-11";

test("a slot click creates a meeting there; a drag moves it, and reload and Back keep the calendar", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/calendar?view=week&date=${DAY}`);
  const grid = page.getByRole("grid", { name: `week calendar ${DAY}` });
  await expect(grid).toBeVisible();

  const slot = grid.getByRole("button", { name: `Create event ${DAY}T10:00`, exact: true });
  await slot.scrollIntoViewIfNeeded();
  const box = await slot.boundingBox();
  if (!box) throw new Error("Slot has no box");
  await page.mouse.click(box.x + 10, box.y + 4);
  await page.getByRole("menuitem", { name: "New meeting", exact: true }).click();
  const window = page.locator("[data-meeting-information-dialog]");
  await expect(window).toBeVisible();
  await expect(window.locator("#meeting-information-Start_DateTime-time")).toHaveValue("10:00");
  await expect(window.locator("#meeting-information-End_DateTime-time")).toHaveValue("11:00");
  await window.locator("#meeting-information-Event_Title").fill("Calendar e2e meeting");
  await window.getByRole("button", { name: "Save", exact: true }).click();
  await expect(window).toBeHidden();
  // The calendar stays open and draws the new meeting.
  const item = grid.getByRole("button", { name: /^Meeting: Calendar e2e meeting,/ });
  await expect(item).toHaveAccessibleName(/Mar 10, 2027, 10:00 AM – 11:00 AM/);

  // One day to the right and one hour down.
  const from = await item.boundingBox();
  const column = await grid.getByRole("gridcell", { name: DAY, exact: true }).boundingBox();
  if (!from || !column) throw new Error("No layout");
  await page.mouse.move(from.x + 8, from.y + 6);
  await page.mouse.down();
  await page.mouse.move(from.x + 8 + column.width / 2, from.y + 30, { steps: 5 });
  await page.mouse.move(from.x + 8 + column.width, from.y + 6 + 48, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole("status").filter({ hasText: "was moved." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`view=week&date=${DAY}`));
  const moved = page.getByRole("button", { name: /^Meeting: Calendar e2e meeting,/ });
  await expect(moved).toHaveAccessibleName(/Mar 11, 2027, 11:00 AM – 12:00 PM/);

  await moved.click();
  await page.getByRole("dialog").getByRole("button", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Meetings/\\d+$`));
  await page.goBack();
  await expect(page.getByRole("grid", { name: `week calendar ${DAY}` })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Meeting: Calendar e2e meeting,/ }),
  ).toHaveAccessibleName(new RegExp(NEXT.slice(8)));
});

test("the workqueue period menu filters the activity queues and survives a reload", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/workqueue`);
  await page.getByRole("button", { name: "Get Started", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const rail = page.getByRole("complementary", { name: "Workqueue queues" });
  await rail.getByRole("button", { name: "Activity period: Today & Overdue" }).click();
  await page.getByRole("menuitemradio", { name: "Next Month", exact: true }).click();
  await expect(page).toHaveURL(/period=next-month/);
  await expect(rail.getByRole("button", { name: "Activity period: Next Month" })).toBeVisible();
  await page.reload();
  await expect(rail.getByRole("button", { name: "Activity period: Next Month" })).toBeVisible();
  await rail.getByRole("button", { name: "Activity period: Next Month" }).click();
  await expect(
    page.getByRole("menuitemradio", { name: "Next Month", exact: true }),
  ).toHaveAttribute("aria-checked", "true");
});
