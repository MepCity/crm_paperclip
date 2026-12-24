import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("Email settings keep signatures and state what is not available", async ({
  page,
}, testInfo) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const base = `/crm/${org.slug}/settings`;
  await page.goto(base);
  await page.getByRole("link", { name: "Email", exact: true }).last().click();
  await expect(page).toHaveURL(`${base}/email-configuration/email-compose-settings`);
  await expect(page.getByRole("heading", { name: "Compose Settings" })).toBeVisible();
  await expect(page.getByText(/No mail account is connected/)).toHaveCount(2);
  await page.getByRole("button", { name: "Add New Signature" }).click();
  await page.getByRole("textbox", { name: "Signature name" }).fill("Team signature");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("This field is required.")).toBeVisible();
  await page.getByRole("textbox", { name: "Signature body" }).fill("Ada Lovelace, Sales");
  await page.screenshot({ path: testInfo.outputPath("signature.png"), fullPage: true });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit signature Team signature" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Ada Lovelace, Sales")).toBeVisible();

  const mutations: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method()))
      mutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  // The reloaded page shows its text before it listens; a click in between goes nowhere.
  await expect(async () => {
    await page.getByRole("tab", { name: "Email Sharing", exact: true }).click();
    await expect(page).toHaveURL(`${base}/email-configuration/email-sharing`, { timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Email Sharing Permissions" })).toBeVisible();
  await expect(page.getByRole("row")).toHaveCount(2);
  await page.getByRole("searchbox", { name: "Search User, Profile" }).fill("no-match");
  await expect(page.getByText("No users found.")).toBeVisible();

  await page.getByRole("tab", { name: "Organization Emails", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Organization Email Addresses" })).toBeVisible();
  await page.getByRole("button", { name: "Add Email Address" }).click();
  await expect(page.getByRole("dialog", { name: "Add Email Address" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(`${base}/email-configuration/organization-emails`);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Organization Email Addresses" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Email Sharing Permissions" })).toBeVisible();

  await page.getByRole("tab", { name: "Custom Email Fields", exact: true }).click();
  const preference = page.getByRole("switch", { name: "Custom email preferences" });
  await expect(preference).not.toBeChecked();
  await expect(preference).toBeDisabled();
  await page.getByRole("tab", { name: "Email Parser", exact: true }).click();
  await expect(page.getByText(/Email Parser data is unavailable/)).toBeVisible();
  await page.getByRole("tab", { name: "BCC Dropbox", exact: true }).click();
  await expect(page).toHaveURL(`${base}/bcc-dropbox`);
  await expect(page.getByText(/No address has been generated/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "BCC Dropbox", exact: true })).toBeVisible();
  expect(mutations).toEqual([]);
});

test("the default signature starts a new message, in Turkish too", async ({ page }) => {
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const language = await page.request.put("/api/personal-settings/language", {
    headers: { Origin: new URL(page.url()).origin },
    data: { language: "tr" },
  });
  expect(language.ok()).toBe(true);
  await page.goto(`/crm/${org.slug}/settings/email-configuration/email-compose-settings`);
  await page.getByRole("button", { name: "Yeni İmza Ekle", exact: true }).click();
  await page.getByRole("textbox", { name: "İmza adı" }).fill("İş");
  await page.getByRole("textbox", { name: "İmza içeriği" }).fill("Saygılarımla");
  await page.getByRole("button", { name: "Kaydet", exact: true }).click();
  await expect(page.getByRole("button", { name: "İş imzasını düzenle" })).toBeVisible();
  await page.goto(`/crm/${org.slug}/tab/Emails`);
  await page
    .getByRole("button", { name: /yeni e-posta|e-posta (oluştur|yaz)/i })
    .first()
    .click();
  await expect(page.getByRole("combobox", { name: "İmza" })).toHaveValue(/.+/);
  await expect(page.getByText("Saygılarımla")).toBeVisible();
});
