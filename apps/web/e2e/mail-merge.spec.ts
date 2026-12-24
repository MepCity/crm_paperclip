import type { Download } from "@playwright/test";
import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

async function bytesOf(download: Download): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

test("a letter is designed, merged with selected contacts and attached to one of them", async ({
  page,
}) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/templates?type=merge`);
  await expect(page.getByText("No records to display.")).toBeVisible();

  await page.getByRole("button", { name: "New Template" }).click();
  await page
    .getByRole("button", { name: /Module/ })
    .last()
    .click();
  await page.getByRole("option", { name: "Contacts" }).last().click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Letter", exact: true }).click();
  await page.getByRole("textbox", { name: "Template name" }).fill("ZZ e2e Letter");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "ZZ e2e Letter", exact: true })).toBeVisible();

  await page.goto(`/crm/${org.slug}/tab/Contacts/list`);
  const rows = page.getByRole("table", { name: "Records" }).locator("tbody tr");
  for (const at of [0, 1]) await rows.nth(at).getByRole("checkbox").check({ force: true });
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Mail Merge" }).click();
  const dialog = page.getByRole("dialog", { name: "Mail Merge" });
  await expect(dialog.getByText("Record 1 of 2")).toBeVisible();
  await expect(dialog.getByRole("region").or(dialog.locator(".print-page"))).toContainText("Dear");
  await dialog.getByRole("button", { name: "Create document" }).click();
  await expect(dialog.getByText("ZZ e2e Letter.pdf")).toBeVisible();
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download" }).click();
  const file = await bytesOf(await downloading);
  expect(file.subarray(0, 5).toString()).toBe("%PDF-");
  expect(file.toString("latin1").match(/\/Type \/Page\n/g)).toHaveLength(2);
  await dialog.getByRole("button", { name: "Close" }).click();

  await rows.first().getByRole("link").first().click();
  await page.getByRole("button", { name: "More Options" }).first().click();
  await page.getByRole("menuitem", { name: "Mail Merge" }).click();
  await dialog.getByText("Attach the document to the record").click();
  await dialog.getByRole("button", { name: "Create document" }).click();
  await expect(dialog.getByText("The document was attached to the record.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("#related-list-attachments")).toContainText(".pdf");
});
