import type { Locator, Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath, moduleRecordEditPath } from "./support/crm-paths";
import { resizeNavigationRailToMaximum } from "./support/navigation-rail";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

// Measured values come from research/specs/activities-form.md › "Visual layout — … (measured)".
// No reference image or pixel snapshot is used; only computed styles and bounding boxes.
const TOLERANCE = 2;
const screenshotDir = process.env.ACTIVITIES_SCREENSHOT_DIR || process.env.PAPERCLIP_SCRATCH_DIR;

test.use({ viewport: { width: 1512, height: 812 }, deviceScaleFactor: 2 });

function near(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(TOLERANCE);
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("element has no bounding box");
  return rect;
}

async function saveVisualScreenshot(page: Page, filename: string) {
  if (screenshotDir) {
    await page.screenshot({ path: `${screenshotDir}/${filename}` });
  }
}

async function expectNoFormChrome(scope: Page | Locator) {
  await expect(scope.getByRole("button", { name: "Client Script" })).toHaveCount(0);
  await expect(scope.getByText("Create Form Views :")).toHaveCount(0);
}

async function expectBoxedField(scope: Page | Locator, field: string, width: number) {
  const row = scope.locator(`[data-form-field="${field}"] [data-record-form-row]`);
  const input = row.locator(".record-control").first();
  near((await box(input)).width, width);
  near((await box(input)).height, 34);
  const style = await row.evaluate((element) => {
    const cs = getComputedStyle(element.querySelector(".record-control") as Element);
    const label = getComputedStyle(element.querySelector("label") as Element);
    return {
      top: cs.borderTopWidth,
      left: cs.borderLeftWidth,
      right: cs.borderRightWidth,
      radius: cs.borderTopLeftRadius,
      labelAlign: label.textAlign,
      marker: cs.boxShadow,
    };
  });
  expect(style).toMatchObject({
    top: "1px",
    left: "1px",
    right: "1px",
    radius: "4px",
    labelAlign: "right",
  });
  expect(style.marker).toContain("rgb(255, 93, 90)");
  expect(style.marker).toContain("inset");
  return input;
}

async function expectTaskFormVisual(page: Page) {
  await resizeNavigationRailToMaximum(page);
  await expectNoFormChrome(page);
  const subject = await box(await expectBoxedField(page, "Subject", 674));
  const card = await box(page.locator("[data-record-form-card]"));
  near(subject.x - card.x, 243);
  const dueDate = await box(page.locator('[data-form-field="Due_Date"] .record-control').first());
  near(dueDate.y - subject.y, 54);
  // Lookup magnifier icon present on Contact and Account (requirement 8).
  await expect(page.getByRole("button", { name: "Open Contact Name lookup" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Related To lookup" })).toBeVisible();
  // The 30 × 18 tracks align with the labels in the form label column.
  for (const field of ["Remind_At", "Recurring_Activity"]) {
    const track = await box(page.locator(`[data-form-field="${field}"] [data-switch-track]`));
    near(track.width, 30);
    near(track.height, 18);
    const label = await box(page.locator(`[data-form-field="${field}"] .record-form-row__label`));
    near(track.y + track.height / 2, label.y + (label.height + 8) / 2);
    // The label is visually hidden (sr-only): no painted text beside the track.
    const labelWidth = await page
      .locator(
        `[data-form-field="${field}"] [data-record-form-control-slot] [data-switch-track] + span`,
      )
      .evaluate((el) => el.getBoundingClientRect().width);
    expect(labelWidth).toBeLessThanOrEqual(1);
  }
}

async function openTaskCreate(page: Page) {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(moduleListDefaultPath(org.slug, "Tasks"));
  await page.getByRole("link", { name: "Create Task", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Create Task" })).toBeVisible();
  return org;
}

test("Create Task matches the measured layout", async ({ page }) => {
  await openTaskCreate(page);
  await expectTaskFormVisual(page);
  await saveVisualScreenshot(page, "our-task-create.png");
});

test("Task Edit keeps the Create layout", async ({ page }) => {
  const org = await openTaskCreate(page);
  await page.getByRole("combobox", { name: "Subject", exact: true }).fill("Visual check");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Tasks/\\d+$`), {
    timeout: 60_000,
  });
  const id = new URL(page.url()).pathname.split("/").filter(Boolean).pop() as string;
  await page.goto(moduleRecordEditPath(org.slug, "Tasks", id));
  await expect(page.getByRole("heading", { name: "Edit Task" })).toBeVisible();
  await expectTaskFormVisual(page);
  await saveVisualScreenshot(page, "our-task-edit.png");
});

async function openMeetingDialog(page: Page) {
  await page.setViewportSize({ width: 1485, height: 812 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(moduleListDefaultPath(org.slug, "Meetings"));
  await page.getByRole("button", { name: "Create Meeting", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Meeting Information" });
  await expect(dialog).toBeVisible();
  return { org, dialog };
}

test("Meeting Information window matches the measured layout", async ({ page }) => {
  const { dialog } = await openMeetingDialog(page);
  await expectNoFormChrome(dialog);
  const modal = await box(dialog);
  near(modal.width, 622);
  await expectBoxedField(dialog, "Event_Title", 390);
  // All day is a 15 × 15 checkbox, not a switch (requirement 11).
  const check = await box(dialog.getByRole("checkbox", { name: "All day" }));
  near(check.width, 15);
  near(check.height, 15);
  // The two halves share a border and span the field width.
  const dateTime = dialog.locator('[data-form-field="Start_DateTime"] [data-record-form-datetime]');
  const parts = dateTime.locator(":scope > div > .record-control");
  const date = await box(parts.first());
  const time = await box(parts.last());
  near(time.x - (date.x + date.width), -1);
  near(time.x + time.width - date.x, 390);
  // Footer actions only: Cancel and Save, no Save and New.
  await expect(dialog.getByRole("button", { name: "Save and New" })).toHaveCount(0);
  await saveVisualScreenshot(page, "our-meeting-dialog.png");
});

test("full Meeting form matches the measured layout", async ({ page }) => {
  const { dialog } = await openMeetingDialog(page);
  await dialog.getByRole("button", { name: "Add more details" }).click();
  await expectNoFormChrome(page);
  await expect(dialog.getByRole("switch", { name: "Repeat" })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Description", exact: true })).toBeVisible();
  await saveVisualScreenshot(page, "our-meeting-full.png");
});

test("Activities lists and record detail do not render copied extra elements", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  // Tasks list: no Related List rail, no Form chrome (MEP-590 blocker)
  await page.goto(moduleListDefaultPath(org.slug, "Tasks"));
  await expect(page.locator("[data-record-rail]")).toHaveCount(0);
  await expect(page.locator("[data-record-rail-control]")).toHaveCount(0);
  await expectNoFormChrome(page);

  // Task detail: the related lists column of the reference, no Client Script / Create Form Views (MEP-591 blocker)
  await page.getByRole("link", { name: "Create Task", exact: true }).click();
  await page.getByRole("combobox", { name: "Subject", exact: true }).fill("Blocker check");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Tasks/\\d+$`), {
    timeout: 60_000,
  });
  await expect(page.locator("[data-record-rail]")).toBeVisible();
  await expect(page.locator("[data-record-rail-control]")).toBeVisible();
  await expectNoFormChrome(page);
});

// Call layout as measured in research/specs/activities-form.md ("Visual layout —
// Call form"): boxed fields, right-aligned labels, wide selects, 3 px vertical
// required bar. Create is measured; Edit is assumed equal (open question).
async function expectCallFormVisual(page: Page) {
  await resizeNavigationRailToMaximum(page);
  await expectNoFormChrome(page);

  // 1. Section headings: Call Information ink x≈350.5, y≈155.5; Purpose Of Outgoing Call x≈351.
  const heading1 = await box(page.getByRole("heading", { name: "Call Information", exact: true }));
  near(heading1.x, 350.5);
  near(heading1.y, 155.5);
  const heading2 = await box(
    page.getByRole("heading", { name: "Purpose Of Outgoing Call", exact: true }),
  );
  near(heading2.x, 351);

  // 2. Vertical positions: Call From/To y=198 (h 32), then about 54 px steps.
  const whoRow = await box(page.locator('[data-form-field="Who_Id"] [data-record-form-row]'));
  near(whoRow.y, 198);
  near(whoRow.height, 32);

  const whatRow = await box(page.locator('[data-form-field="What_Id"] [data-record-form-row]'));
  near(whatRow.y, 253);

  const typeRow = await box(page.locator('[data-form-field="Call_Type"] [data-record-form-row]'));
  near(typeRow.y, 308);

  const statusRow = await box(
    page.locator('[data-form-field="Outgoing_Call_Status"] [data-record-form-row]'),
  );
  near(statusRow.y, 363);

  const startRow = await box(
    page.locator('[data-form-field="Call_Start_Time"] [data-record-form-row]'),
  );
  near(startRow.y, 418);

  const ownerRow = await box(page.locator('[data-form-field="Owner"] [data-record-form-row]'));
  near(ownerRow.y, 473);

  const subjectRow = await box(page.locator('[data-form-field="Subject"] [data-record-form-row]'));
  near(subjectRow.y, 528);

  const reminderRow = await box(
    page.locator('[data-form-field="Reminder"] [data-record-form-row]'),
  );
  near(reminderRow.y, 582);

  const row = page.locator('[data-form-field="Call_Type"] [data-record-form-row]');
  const rowStyle = await row.evaluate((el) => {
    const cs = getComputedStyle(el);
    const label = el.querySelector("label") as HTMLElement;
    return {
      labelAlign: getComputedStyle(label).textAlign,
      borders: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth],
    };
  });
  // Full perimeter border (not Task's underline) and right-aligned label.
  expect(rowStyle.labelAlign).toBe("right");
  expect(rowStyle.borders.every((w) => w !== "0px")).toBe(true);
  const rect = await box(row);
  const card = await box(page.locator("[data-record-form-card]"));
  near(rect.x - card.x, 243);
  near(rect.width, 530);
  // Required bar: 3 px wide vertical segment.
  const bar = await row.evaluate((el) => {
    const s = getComputedStyle(el, "::before");
    return { width: s.width, height: s.height };
  });
  expect(bar.width).toBe("3px");

  // Title band is white (#FFFFFF), not Task's pale fill.
  const band = await page
    .locator("[data-record-form-strip]")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(band).toBe("rgb(255, 255, 255)");

  // 7. Call Start Time: date 210 px, time 76 px, 9 px gap, divider #C8CDD6.
  const dt = page.locator('[data-form-field="Call_Start_Time"] .record-form-datetime');
  const parts = await dt.evaluate((el) =>
    [...el.children].map((c) => c.getBoundingClientRect()).map((r) => ({ x: r.x, w: r.width })),
  );
  const [date, time] = parts as [{ x: number; w: number }, { x: number; w: number }];
  near(date.w, 210);
  near(time.w, 76);
  near(time.x - (date.x + date.w), 9);

  const dtDivider = await dt.evaluate((el) => {
    const s = getComputedStyle(el, "::after");
    const r = el.getBoundingClientRect();
    return {
      x: r.x + Number.parseFloat(s.left),
      w: Number.parseFloat(s.width),
      color: s.backgroundColor,
    };
  });
  near(dtDivider.x - startRow.x, 223);
  near(dtDivider.w, 1);
  expect(dtDivider.color).toBe("rgb(200, 205, 214)");

  // No Repeat field; Reminder is a dropdown, not a toggle.
  await expect(page.getByRole("switch", { name: "Repeat" })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Reminder" })).toHaveCount(0);

  // 4. Related To: no module prefix dropdown; plain label + input + magnifier.
  await expect(page.locator('[data-form-field="What_Id"] .record-prefix-select')).toHaveCount(0);
  await expect(page.locator('[data-form-field="What_Id"] input')).toBeVisible();
  await expect(page.locator('[data-form-field="What_Id"] .record-input-end')).toBeVisible();

  // 3. Call From/To selector ends just before the field box.
  const whoCaret = await box(page.locator('[data-form-field="Who_Id"] .record-form-caret'));
  expect(whoRow.x - whoCaret.x).toBeGreaterThanOrEqual(19);
  expect(whoRow.x - whoCaret.x).toBeLessThanOrEqual(30);

  // 5 & 6. Lookup and Owner right cells: #F0F4FF fill.
  for (const field of ["Who_Id", "What_Id", "Owner"]) {
    const endCell = page.locator(`[data-form-field="${field}"] .record-input-end`);
    await expect(endCell).toBeVisible();
    const cellStyle = await endCell.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, bl: s.borderLeftWidth };
    });
    expect(cellStyle.bg).toBe("rgb(240, 244, 255)");
    expect(cellStyle.bl).not.toBe("0px");
  }
}

async function openCallCreate(page: Page) {
  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(moduleListDefaultPath(org.slug, "Calls"));
  await page.goto(`/crm/${org.slug}/tab/Calls/create`);
  await expect(page.getByRole("heading", { name: "Create Call" })).toBeVisible();
  return org;
}

test("Create Call matches the measured layout", async ({ page }) => {
  await openCallCreate(page);
  // 8. Opening focus on Call From/To (Who_Id), not Call Owner.
  await expect(page.locator('[data-form-field="Who_Id"] input')).toBeFocused();
  await expect(page.locator('[data-form-field="Who_Id"] [data-record-form-row]')).toHaveCSS(
    "border-color",
    "rgb(84, 100, 242)",
  );
  await expect(page.locator('[data-form-field="Owner"] [data-record-form-row]')).not.toHaveCSS(
    "border-color",
    "rgb(84, 100, 242)",
  );
  await expectCallFormVisual(page);
  await saveVisualScreenshot(page, "our-call-create.png");
});

test("Call Edit keeps the Create layout", async ({ page }) => {
  const org = await openCallCreate(page);
  await page.goto(moduleRecordEditPath(org.slug, "Calls", "150000000000000001"));
  await expect(page.getByRole("heading", { name: "Edit Call" })).toBeVisible();
  await expectCallFormVisual(page);
  await saveVisualScreenshot(page, "our-call-edit.png");
});
