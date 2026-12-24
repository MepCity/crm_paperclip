import { signUpNewUser } from "./support/auth";
import { moduleListDefaultPath, moduleRecordPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

const TASKS_TAB = "Tasks";
// Seeded task linked to a contact (Who_Id) and no related record.
const CONTACT_TASK_ID = "110000000000000249";

async function openTaskFromList(page: import("@playwright/test").Page, orgSlug: string) {
  await page.goto(moduleListDefaultPath(orgSlug, TASKS_TAB));
  const row = page.locator("table[aria-label='Records']").getByRole("link", { name: "Task 250" });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await expect(page).toHaveURL(moduleRecordPath(orgSlug, TASKS_TAB, CONTACT_TASK_ID));
  await expect(page.locator("[data-record-frame]")).toBeVisible();
}

test.describe("Tasks record detail", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1470, height: 835 });
  });

  test("opens from the list with header actions, business card and details", async ({
    page,
    pageErrors,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openTaskFromList(page, org.slug);
    const header = page.locator("[data-record-header]");
    await expect(header.getByText("Task 250")).toBeVisible();
    await expect(header.getByRole("button", { name: "Add Tags" })).toBeVisible();
    // Close Task comes before Edit, More Options last.
    const wanted = ["Close Task", "Edit", "More Options", "Previous Record", "Next Record"];
    const names = await header
      .locator("button, a")
      .evaluateAll((els) =>
        els.map((el) => (el.textContent?.trim() || el.getAttribute("aria-label") || "").trim()),
      );
    expect(names.filter((n) => wanted.includes(n))).toEqual(wanted);
    await expect(header.locator("[data-record-portrait]")).toBeVisible();
    // Last Update sits in the tab row, at its end.
    await expect(page.locator("[data-record-tab-row]").getByText(/Last Update/i)).toBeVisible();
    await expect(page.locator("[data-record-rail-control]")).toHaveCount(1);

    const card = page.getByRole("region", { name: "Business card" });
    const cardText = (await card.innerText()).replace(/\s+/g, " ");
    const positions = ["Priority", "Due Date", "Status", "Related To", "Task Owner"].map((label) =>
      cardText.indexOf(label),
    );
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
    await expect(page.getByText("Task Information")).toBeVisible();
    expect(cardText).toMatch(/Due Date\s*\d{2}\.\d{2}\.\d{4}/);
    const infoText = (await page.locator("[data-record-frame]").innerText()).replace(/\s+/g, " ");
    const infoStart = infoText.indexOf("Task Information");
    const infoPositions = ["Task Owner", "Subject", "Due Date", "Contact Name", "Related To"].map(
      (label) => infoText.indexOf(label, infoStart),
    );
    expect(infoPositions.every((p) => p >= 0)).toBe(true);
    expect(infoPositions).toEqual([...infoPositions].sort((x, y) => x - y));
    // Notes and attachments in the side column.
    await expect(page.locator("[data-record-rail]")).toBeVisible();
    await expect
      .poll(() =>
        page
          .locator("[data-related-card]")
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-related-card"))),
      )
      .toEqual(["notes", "attachments"]);
    // A narrow window gives the room of the side column to the record.
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(page.locator("[data-record-rail]")).toBeHidden();
    await expect(page.locator("[data-record-side-panel]")).toBeVisible();
    await expect(page.getByRole("link", { name: "Add Link" })).toBeVisible();
    // On a phone the panel is under the record, which keeps the whole width.
    await page.setViewportSize({ width: 390, height: 800 });
    const width = async (part: string) => (await page.locator(part).boundingBox())?.width ?? 0;
    await expect.poll(() => width("[data-record-scroller]")).toBeGreaterThan(300);
    expect(await width("[data-record-side-panel]")).toBeGreaterThan(300);
    if (size) await page.setViewportSize(size);
    await expect(page.locator("[data-record-rail]")).toBeVisible();
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("Related To shows the plural module suffix without a link", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    // Seeded task related to a deal (What_Id) and no person.
    await page.goto(moduleRecordPath(org.slug, TASKS_TAB, "110000000000000247"));
    await expect(page.locator("[data-record-frame]")).toBeVisible({ timeout: 15_000 });
    const card = page.getByRole("region", { name: "Business card" });
    await expect(card).toContainText("- Deals", { timeout: 15_000 });
    await expect(page.getByText("- Deals")).toHaveCount(2);
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("More Options lists every row", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openTaskFromList(page, org.slug);
    await page
      .locator("[data-record-header]")
      .getByRole("button", { name: "More Options" })
      .click();
    await expect(page.getByRole("menuitem")).toHaveText([
      "Clone",
      "Share",
      "Delete",
      "Print Preview",
      "Customize Business Card",
      "Organize Task Details",
      "Add Related List",
      "Create Button",
      "Create Client Script",
    ]);
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("Timeline shows its empty state", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openTaskFromList(page, org.slug);
    const frame = page.locator("[data-record-frame]");
    await frame.getByRole("tab", { name: "Timeline" }).click();
    await expect(frame.locator("[data-timeline-history]")).toBeVisible();
    await expect(frame.getByText("No logs found")).toBeVisible();
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("Timeline History shows a row after an inline edit", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openTaskFromList(page, org.slug);
    const subjectRow = page.locator('[data-detail-field="Subject"]');
    await subjectRow.hover();
    await subjectRow.getByRole("button", { name: "Edit Subject value" }).click();
    const input = subjectRow.getByRole("textbox");
    await input.fill("History Task Subject");
    await input.press("Enter");
    await expect(subjectRow).toContainText("History Task Subject");
    const frame = page.locator("[data-record-frame]");
    await frame.getByRole("tab", { name: "Timeline" }).click();
    const history = frame.locator("[data-timeline-history]");
    await expect(history).toBeVisible();
    await expect(history.getByText("No logs found")).toHaveCount(0);
    await expect(
      history.getByText(/Subject changed from .* to History Task Subject/),
    ).toBeVisible();
    await page.reload();
    await frame.getByRole("tab", { name: "Timeline" }).click();
    await expect(
      history.getByText(/Subject changed from .* to History Task Subject/),
    ).toBeVisible();
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("right panel shows person, Deal Summary and Open Activities", async ({
    page,
    pageErrors,
  }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openTaskFromList(page, org.slug);
    const panel = page.locator("[data-record-side-panel]");
    await expect(panel.getByRole("link", { name: /Contact/ }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(panel.getByRole("region", { name: "Deal Summary" })).toBeVisible();
    const open = panel.getByRole("region", { name: "Open Activities" });
    for (const name of ["Tasks", "Meetings", "Calls"]) {
      await expect(open.getByRole("button", { name })).toBeVisible();
    }
    const callButtons = panel.getByRole("button", { name: /^Call (phone|mobile)$/ });
    await expect(callButtons).toHaveCount(2);
    for (const index of [0, 1]) {
      const box = await callButtons.nth(index).locator("svg").boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(0);
    }
    // The seeded contact has Deals and open tasks, so the panel is live.
    const dealSummary = panel.getByRole("region", { name: "Deal Summary" });
    await expect(dealSummary.getByRole("link").first()).toBeVisible({ timeout: 15_000 });
    const tasksCount = open.getByRole("button", { name: /Tasks/ }).locator("[data-count-badge]");
    await expect(tasksCount).not.toHaveText("0");
    ignoreFailedResponses(pageErrors, [400]);
  });

  test("Close Task completes an open task and hides the button", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);
    await openTaskFromList(page, org.slug);
    const header = page.locator("[data-record-header]");
    const close = header.getByRole("button", { name: "Close Task" });
    await expect(close).toBeVisible();
    await close.click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(close).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Business card" })).toContainText("Completed");
    ignoreFailedResponses(pageErrors, [400]);
  });
});
