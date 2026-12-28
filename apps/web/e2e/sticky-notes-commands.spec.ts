import { expectNoA11yViolations } from "./support/a11y";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("a sticky note keeps its place and text for its owner, everywhere", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/tab/Leads`);
  await page.getByRole("button", { name: "Sticky Notes" }).click();
  const create = page.getByRole("button", { name: "Create New Sticky Note" });
  await expect(create.locator("svg")).toHaveCSS("width", "20px");
  await create.click();
  const text = page.getByRole("textbox", { name: "Text of the note" });
  await expect(text).toBeFocused();
  await page.keyboard.type("Call Şükrü");
  const note = page.getByRole("group", { name: "Sticky note: Call Şükrü" });
  await note.getByRole("button", { name: "Background Color", exact: true }).click();
  await page.getByRole("button", { name: "Green" }).click();
  await expect(note).toHaveAttribute("data-color", "green");

  // By mouse and by keyboard.
  const handle = note.getByRole("button", { name: "Move note" });
  const from = await handle.boundingBox();
  if (!from) throw new Error("The note has no place.");
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 320, from.y + 110, { steps: 5 });
  await page.mouse.up();
  await handle.press("ArrowDown");
  const saved = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && /sticky_notes/.test(response.url()),
  );
  await note.getByRole("button", { name: "Resize note" }).press("Shift+ArrowRight");
  expect((await saved).ok()).toBe(true);
  const box = await note.boundingBox();
  // 300 to the right; the handle begins a little inside the note.
  expect(Math.abs((box?.x ?? 0) - (from.x + 300))).toBeLessThan(10);
  await expectNoA11yViolations(page, { include: ["[data-testid=sticky-notes]"] });
  // A private note does not go on paper with the page.
  await page.emulateMedia({ media: "print" });
  await expect(note).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // Another page and another browser of the same person show the same note.
  const other = await browser.newContext({
    storageState: await page.context().storageState(),
    ...(baseURL ? { baseURL } : {}),
  });
  const second = await other.newPage();
  await second.goto(`/crm/${org.slug}/settings`);
  await second.getByRole("button", { name: "Sticky Notes" }).click();
  const same = second.getByRole("group", { name: "Sticky note: Call Şükrü" });
  await expect(same).toHaveAttribute("data-color", "green");
  expect(await same.boundingBox()).toEqual(box);
  // Closing the browser would take a save with it that is still under way.
  const minimised = second.waitForResponse(
    (response) => response.request().method() === "PATCH" && /sticky_notes/.test(response.url()),
  );
  await same.getByRole("button", { name: "Minimize" }).click();
  await expect(same.getByRole("textbox")).toHaveCount(0);
  expect((await minimised).ok()).toBe(true);
  await other.close();
  await page.reload();
  await page.getByRole("button", { name: "Sticky Notes" }).click();
  await expect(note.getByRole("button", { name: "Restore" })).toBeVisible();
  await expect(note.getByRole("textbox")).toHaveCount(0);
  await note.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Yes" }).click();
  await expect(note).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sticky Notes" })).toBeFocused();
});

test("the command window is used with the keyboard alone and runs an administrator's command", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const dialog = page.getByRole("dialog");
  await page.goto(`/crm/${org.slug}/settings/client-script`);
  await page.getByRole("button", { name: "Create New Script" }).click();
  await dialog.getByLabel("Name *").fill("Where am I");
  await dialog.getByLabel("Page *").selectOption({ label: "Command" });
  await expect(dialog.getByLabel("Module *")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Next" }).click();
  await page.getByLabel("Code of the script").fill('page.message("You see " + page.module);');
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Version 2/).first()).toBeVisible();

  // The keys work once the page has read them.
  const read = page.waitForResponse(/command_window$/);
  await page.goto(`/crm/${org.slug}/tab/Leads`);
  await read;
  const field = page.getByRole("combobox", { name: "Command" });
  await expect(async () => {
    await page.keyboard.press("c");
    await page.keyboard.press("c");
    await expect(field).toBeFocused({ timeout: 500 });
  }).toPass();
  await field.fill("");
  await expectNoA11yViolations(page, { include: ["[data-testid=command-window]"] });
  await page.keyboard.type("where");
  await page.keyboard.press("Enter");
  await expect(page.getByText("You see Leads")).toBeVisible();

  // Only the commands of the organization are offered, no pages or records.
  await page.getByRole("button", { name: "Commands" }).press("Enter");
  await expect(page.getByText("Start typing a command")).toBeVisible();
  await field.fill("workflow rules");
  await expect(page.getByText('Nothing found for "workflow rules".')).toBeAttached();
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Commands" })).toBeFocused();
});

test("every button of the bottom bar can be reached on a phone", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/crm/${org.slug}/settings`);
  const bar = page.getByRole("contentinfo");
  for (const name of ["My Pins", "Commands", "Sticky Notes", "Help"])
    await expect(bar.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 1 });
  await bar.getByRole("button", { name: "Commands" }).click();
  await expect(page.getByRole("combobox", { name: "Command" })).toBeFocused();
});
