import { signUpNewUser } from "./support/auth";
import { createOrganization } from "./support/org";
import { expect, test } from "./support/test";

test("tabular report create, run, reopen and revision update persist", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 2048, height: 1163 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/tab/Reports`);
  await page.getByRole("button", { name: "Create Report", exact: true }).click();
  await page.getByRole("button", { name: /Select Primary Module/ }).click();
  await page.getByRole("option", { name: "Leads", exact: true }).click();
  await page.screenshot({
    path: testInfo.outputPath("report-module-selected.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const builder = page.getByRole("region", { name: "Report Builder", exact: true });
  // The modules of the report come first.
  await builder.getByRole("button", { name: "Continue", exact: true }).click();
  const tick = (name: string) =>
    builder
      .locator("label")
      .filter({ has: page.getByRole("checkbox", { name, exact: true }) })
      .click();
  await builder.getByRole("button", { name: "Edit Columns", exact: true }).click();
  await builder.getByRole("button", { name: "Clear all" }).click();
  await tick("Last Name");
  await tick("Company");
  await builder.getByRole("button", { name: "Done", exact: true }).click();
  await builder.getByRole("button", { name: /^Move Company:/ }).press("ArrowUp");
  await builder.getByRole("tab", { name: "Filters", exact: true }).click();
  await builder.getByRole("button", { name: "Edit Filters", exact: true }).click();
  const filter = page.getByRole("dialog", { name: "Add Filter" });
  await filter.getByRole("combobox", { name: "Field 1" }).selectOption("Last_Name");
  await filter.getByRole("combobox", { name: "Operator 1" }).selectOption("contains");
  await filter.getByRole("textbox", { name: "Value 1" }).fill("Unique no-match");
  await filter.getByRole("button", { name: "Save", exact: true }).click();
  await builder.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByRole("region", { name: "Report results" })).toContainText(
    "Total records: 0",
  );
  await builder.getByRole("button", { name: "Edit", exact: true }).click();
  await builder.getByRole("button", { name: "Edit Row Groups", exact: true }).click();
  await tick("Address - City");
  await builder.getByRole("button", { name: "Done", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("report-builder.png"), fullPage: true });
  await builder.getByRole("button", { name: "Save", exact: true }).click();
  const save = page.getByRole("dialog", { name: "Save Report" });
  await save.getByRole("textbox", { name: "Report Name" }).fill("Pipeline review");
  await save.getByRole("button", { name: /^Folder/ }).click();
  await page.getByRole("option", { name: "Lead Reports", exact: true }).click();
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/${org.slug}/tab/Reports/[0-9a-f-]+$`));
  const savedUrl = page.url();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Pipeline review", exact: true }).last(),
  ).toBeVisible();
  // An empty report has no groups to name; its columns keep the order they were moved to.
  await expect(page.getByRole("columnheader")).toContainText(["Company", "Last Name"]);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(
    builder.getByRole("region", { name: "Row Groups" }).getByRole("listitem"),
  ).toContainText("City");
  await builder.getByRole("tab", { name: "Filters", exact: true }).click();
  await builder.getByRole("button", { name: "Edit Filters", exact: true }).click();
  await expect(filter.getByRole("combobox", { name: "Operator 1" })).toHaveValue("contains");
  await expect(filter.getByRole("textbox", { name: "Value 1" })).toHaveValue("Unique no-match");
  await filter.getByRole("button", { name: "Cancel", exact: true }).click();
  await builder.getByRole("button", { name: "Save", exact: true }).click();
  await save.getByRole("textbox", { name: "Report Name" }).fill("Pipeline review updated");
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(savedUrl);
  await page.goto(`/crm/${org.slug}/tab/Reports`);
  await expect(
    page.getByRole("link", { name: "Pipeline review updated", exact: true }),
  ).toBeVisible();
  const other = await createOrganization(page);
  await page.goto(`/crm/${other.slug}/tab/Reports`);
  await expect(
    page.getByRole("link", { name: "Pipeline review updated", exact: true }),
  ).toHaveCount(0);
});

test("assignment rule and unverified organization address survive reload", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 2048, height: 1163 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  await page.goto(`/crm/${org.slug}/settings/assignment-rules`);
  await page.getByRole("button", { name: "Create Assignment Rule", exact: true }).click();
  await page.getByRole("combobox", { name: "Module", exact: true }).selectOption("Leads");
  await page.getByRole("textbox", { name: "Rule Name", exact: true }).fill("Review routing");
  await page.screenshot({ path: testInfo.outputPath("assignment-create.png"), fullPage: true });
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Default owner when no entry matches" })
    .selectOption({ index: 1 });
  await page.getByRole("button", { name: "Remove entry 1", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/assignment-rules\/[0-9a-f-]+$/);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Rule Name" })).toHaveValue("Review routing");
  await page.getByRole("link", { name: "Back to rules" }).click();
  await expect(page.getByRole("link", { name: "Review routing", exact: true })).toBeVisible();
  await page.goto(`/crm/${org.slug}/settings/email-configuration/organization-emails`);
  await page.getByRole("button", { name: "Add Email Address", exact: true }).click();
  await page.getByRole("textbox", { name: "Display Name", exact: true }).fill("Support");
  await page
    .getByRole("textbox", { name: "Email Address", exact: true })
    .fill("support@example.test");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "support@example.test", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Unverified", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/can be verified only once a mail provider is connected/),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("organization-address-pending.png"),
    fullPage: true,
  });
  // Duplicate addresses remain visible as a recoverable conflict, with the draft intact.
  await page.getByRole("button", { name: "Add Email Address", exact: true }).click();
  await page.getByRole("textbox", { name: "Display Name", exact: true }).fill("Duplicate");
  await page
    .getByRole("textbox", { name: "Email Address", exact: true })
    .fill("support@example.test");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("already exists");
  await expect(page.getByRole("textbox", { name: "Display Name", exact: true })).toHaveValue(
    "Duplicate",
  );
});

test("Turkish definition write screens preserve translated labels and pending states", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 2048, height: 1163 });
  await signUpNewUser(page);
  const org = await createOrganization(page);
  const language = await page.request.put("/api/personal-settings/language", {
    headers: { Origin: new URL(page.url()).origin },
    data: { language: "tr" },
  });
  expect(language.ok()).toBe(true);
  await page.goto(`/crm/${org.slug}/tab/Reports`);
  await page.getByRole("button", { name: "Rapor Oluştur", exact: true }).click();
  await page.getByRole("button", { name: /Birincil Modül Seç/ }).click();
  await page.getByRole("option", { name: "Müşteri Adayları", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("report-entry-tr.png"), fullPage: true });
  await page.getByRole("button", { name: "Devam", exact: true }).click();
  const builder = page.getByRole("region", { name: "Rapor Oluşturucu", exact: true });
  await builder.getByRole("button", { name: "Devam", exact: true }).click();
  await builder.getByRole("button", { name: "Düzenle: Sütunlar", exact: true }).click();
  await builder.getByRole("button", { name: "Tümünü temizle" }).click();
  await builder
    .locator("label")
    .filter({ has: page.getByRole("checkbox", { name: "Soyadı", exact: true }) })
    .click();
  await builder.getByRole("button", { name: "Bitti", exact: true }).click();
  await builder.getByRole("tab", { name: "Filtreler", exact: true }).click();
  await builder.getByRole("button", { name: "Düzenle: Filtreler", exact: true }).click();
  const filter = page.getByRole("dialog", { name: "Filtre Ekle" });
  await filter.getByRole("combobox", { name: "1. alan" }).selectOption("Last_Name");
  await filter.getByRole("combobox", { name: "1. operatör" }).selectOption("starts_with");
  await filter.getByRole("textbox", { name: "1. değer" }).fill("No-match");
  await filter.getByRole("button", { name: "Kaydet", exact: true }).click();
  await builder.getByRole("button", { name: "Çalıştır", exact: true }).click();
  await expect(page.getByRole("region", { name: "Rapor sonuçları" })).toContainText(
    "Toplam Kayıtlar: 0",
  );
  await page.screenshot({ path: testInfo.outputPath("report-builder-tr.png"), fullPage: true });
  await page.goto(`/crm/${org.slug}/settings/assignment-rules`);
  await page.getByRole("button", { name: "Atama Kuralı Oluştur", exact: true }).click();
  await page.getByRole("combobox", { name: "Modül", exact: true }).selectOption("Leads");
  await page.getByRole("textbox", { name: "Kural Adı", exact: true }).fill("Review routing TR");
  await page.screenshot({ path: testInfo.outputPath("assignment-create-tr.png"), fullPage: true });
  await page.getByRole("button", { name: "Sonraki", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Yeni Atama Kuralı/ })).toBeVisible();
  await page.goto(`/crm/${org.slug}/settings/email-configuration/organization-emails`);
  await page.getByRole("button", { name: "Yeni E-posta Adresi", exact: true }).click();
  await page.getByRole("textbox", { name: "Görünen Ad", exact: true }).fill("Support");
  await page
    .getByRole("textbox", { name: "E-posta Adresi", exact: true })
    .fill("support@example.test");
  await page.screenshot({
    path: testInfo.outputPath("organization-address-form-tr.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Kaydet", exact: true }).click();
  await expect(page.getByText("Doğrulanmamış", { exact: true })).toBeVisible();
  await expect(page.getByText(/e-posta sağlayıcısı bağlandığında doğrulanabilir/)).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("organization-address-pending-tr.png"),
    fullPage: true,
  });
});
