import { signUpNewUser } from "./support/auth";
import { moduleRecordPath } from "./support/crm-paths";
import { createOrganization } from "./support/org";
import { createRecord } from "./support/records";
import { expect, ignoreFailedResponses, test } from "./support/test";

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

test("an administrator opens and closes sending, and a send button says when it is closed", async ({
  page,
  pageErrors,
}, testInfo) => {
  await page.setViewportSize({ width: 1470, height: 835 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const language = await page.request.put("/api/personal-settings/language", {
    headers: { Origin: new URL(page.url()).origin },
    data: { language: "tr" },
  });
  expect(language.ok()).toBe(true);
  const contact = await createRecord(page, org.slug, "Contacts", {
    Last_Name: "Örnek",
    Email: "ornek@example.test",
  });
  const compose = page.getByRole("dialog", { name: "Yeni İleti" });
  const openCompose = async () => {
    await page.goto(moduleRecordPath(org.slug, "Contacts", contact));
    await page
      .locator("[data-record-header]")
      .getByRole("button", { name: "E-posta Gönder" })
      .click();
    await expect(compose).toBeVisible();
  };
  const send = async () => {
    await compose.getByRole("textbox", { name: "Konu" }).fill("Deneme");
    await compose.getByRole("textbox", { name: "İleti", exact: true }).fill("Merhaba");
    await compose.getByRole("button", { name: "Gönder", exact: true }).click();
  };
  const closed = "E-posta gönderme izni kapalı. Yönetici, Ayarlar > Kanallar > E-posta";

  // A new organization starts closed: told on opening, and by the server on Send.
  await openCompose();
  await expect(compose.getByRole("alert")).toContainText(closed);
  await send();
  await expect(compose.getByRole("alert")).toHaveCount(2);
  await expect(compose.getByRole("alert").last()).toContainText(closed);
  await page.screenshot({ path: testInfo.outputPath("sending-closed.png") });

  const settings = `/crm/${org.slug}/settings/email-configuration/organization-emails`;
  await page.goto(settings);
  const sending = page.getByRole("region", { name: "E-posta gönderimi" });
  const save = sending.getByRole("button", { name: "Gönderim İznini Kaydet" });
  await expect(sending.getByRole("radio", { name: "Kapalı" })).toBeChecked();
  await sending.getByText("Yalnızca deneme adresine", { exact: true }).click();
  await sending.getByRole("textbox", { name: /Deneme adresi/ }).fill("deneme@example.test");
  await save.click();
  await expect(sending.getByRole("status")).toHaveText("E-posta gönderimi ayarı kaydedildi.");
  await page.screenshot({ path: testInfo.outputPath("sending-setting.png") });

  await openCompose();
  await expect(compose.getByText(/^Deneme aşaması/)).toBeVisible();

  await page.goto(settings);
  await sending.getByText("Herkese açık", { exact: true }).click();
  await save.click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("gerçek müşteriler e-posta alabilir");
  await page.screenshot({ path: testInfo.outputPath("sending-question.png") });
  await question.getByRole("button", { name: "Herkese Aç" }).click();
  await expect(sending.getByRole("status")).toBeVisible();
  await page.reload();
  await expect(sending.getByRole("radio", { name: "Herkese açık" })).toBeChecked();

  await openCompose();
  await expect(
    compose.getByText(/bağlı değil|bağlı bir e-posta hesabı yok/i).first(),
  ).toBeVisible();
  await expect(compose.getByText(/izni kapalı|Deneme aşaması/)).toHaveCount(0);
  ignoreFailedResponses(pageErrors, [400, 409]);
});
