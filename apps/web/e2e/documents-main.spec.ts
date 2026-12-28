import type { Page } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, ignoreFailedResponses, test } from "./support/test";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\n");
const text = (name: string, content: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(content),
});

async function openDocuments(page: Page) {
  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/tab/Documents`);
  await expect(page.getByRole("checkbox", { name: "Select Accounts", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add team folder" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Projects");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("button", { name: "Projects", exact: true })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.getByText("No items available.", { exact: true })).toBeVisible();
  return org;
}

const rows = (page: Page) => page.getByRole("list", { name: "Documents" }).getByRole("listitem");

async function rowAction(page: Page, name: string, action: string) {
  await page.getByRole("button", { name: `More actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

test("Documents: upload, preview, version, trash and restore survive a reload", async ({
  page,
  pageErrors,
}) => {
  await openDocuments(page);
  const input = page.getByTestId("document-input");
  await input.setInputFiles([
    { name: "Plan.pdf", mimeType: "application/pdf", buffer: PDF },
    text("notes.txt", "first <b>text</b>"),
    { name: "page.html", mimeType: "text/html", buffer: Buffer.from("<script>1</script>") },
  ]);
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText(/This file type is not allowed/)).toBeVisible();

  await input.setInputFiles([text("notes.txt", "second")]);
  const stored = page.waitForResponse((response) => response.url().includes("on_conflict=version"));
  await page.getByRole("button", { name: "Add as new version" }).click();
  expect((await stored).ok()).toBe(true);
  await page.reload();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "notes.txt", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("second")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  await rowAction(page, "notes.txt", "Versions");
  const panel = page.getByRole("region", { name: "Details" });
  await expect(panel.getByText("Version 2 · Current")).toBeVisible();
  await panel.getByRole("button", { name: "Restore" }).click();
  await expect(panel.getByText("Version 3 · Current")).toBeVisible();
  await page.getByRole("button", { name: "notes.txt", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("first <b>text</b>")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  await rowAction(page, "Plan.pdf", "Move to Trash");
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Trash", exact: true }).click();
  await rowAction(page, "Plan.pdf", "Restore");
  await expect(page.getByText("No items available.")).toBeVisible();
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await expect(rows(page)).toHaveCount(2);

  const download = page.waitForEvent("download");
  await rowAction(page, "Plan.pdf", "Download");
  expect((await download).suggestedFilename()).toBe("Plan.pdf");
  // The server's answer to page.html, the only refused request.
  expect(pageErrors.filter((error) => error.includes("status of 400"))).toHaveLength(1);
  ignoreFailedResponses(pageErrors, [400]);
});

test("Documents: a document attached to a record shows up in My Folders", async ({ page }) => {
  const org = await openDocuments(page);
  await page.getByTestId("document-input").setInputFiles([text("terms.txt", "terms")]);
  await expect(rows(page)).toHaveCount(1);

  const lead = await createRecord(page, org.slug, "Leads", {
    Last_Name: "Attachment check",
    Company: "Example",
  });
  await page.goto(`/crm/${org.slug}/tab/Leads/${lead}`);
  const card = page.locator("#related-list-attachments");
  await card.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Documents" }).click();
  const dialog = page.getByRole("dialog", { name: "Attach from Documents" });
  await dialog.getByRole("button", { name: "Projects", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "terms.txt" }).check();
  await dialog.getByRole("button", { name: "Attach 1 file" }).click();
  await expect(card.getByText("terms.txt")).toBeVisible();

  await page.goto(`/crm/${org.slug}/tab/Documents`);
  const contents = page.getByRole("list", { name: "Documents", exact: true });
  for (const name of ["Leads", "Attachment check", "Attachments"]) {
    await contents.getByRole("button", { name, exact: true }).click();
  }
  await expect(contents.getByRole("button", { name: "terms.txt", exact: true })).toBeVisible();
});
