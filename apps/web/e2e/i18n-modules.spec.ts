import { signUpNewUser } from "./support/auth";
import { waitForOverlayMotion } from "./support/menu";
import { createOrganization } from "./support/org";
import { expect, ignoreFailedResponses, test } from "./support/test";

test.describe("CRM modules Turkish localization", () => {
  test("renders Leads list, create form, detail, and module empty states in Turkish", async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 2048, height: 1163 });
    await signUpNewUser(page);
    const org = await createOrganization(page);

    // Switch user interface language to Turkish in personal settings
    await page.goto(`/crm/${org.slug}/settings/personal-settings`);
    await page.getByRole("button", { name: "Edit locale information" }).click();
    await page.getByLabel("Language", { exact: true }).selectOption("tr");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");

    // 1. Leads list view
    await page.goto(`/crm/${org.slug}/tab/Leads/list`);
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(
      page.getByRole("link", { name: "Müşteri Adayı Oluştur", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Sistem Tanımlı Filtreler")).toBeVisible();
    await expect(page.getByText("Alanlara Göre Filtrele")).toBeVisible();
    await expect(page.getByText(/Toplam Kayıtlar/)).toBeVisible();

    await expect(
      page.getByRole("heading", { name: "Müşteri Adayları", exact: true }),
    ).toBeVisible();
    await expect(page.locator("[data-view-pill]")).toHaveText("Tüm Müşteri Adayları");
    await page.getByRole("button", { name: "Özel görünümler", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Görünümleri ara" })).toBeVisible();
    // A group without views is not listed, so the menu starts with the public ones.
    const viewMenu = page.getByRole("menu", { name: "Özel görünümler" });
    const viewEntries = viewMenu.getByRole("menuitem");
    await expect(viewEntries.first()).toHaveText("Ortak Görünümler");
    for (const name of [
      "Tüm Müşteri Adayları",
      "Özel görünümleri Açılır Menü olarak göster",
      "Yeni Özel Görünüm",
      "Özel Görünüm Yönet",
    ])
      await expect(viewEntries.filter({ hasText: name })).toHaveCount(1);
    await waitForOverlayMotion(viewMenu.locator(".."));
    await page.screenshot({ path: testInfo.outputPath("leads-views-tr.png") });
    await page.keyboard.press("Escape");

    // 2. Leads create form view
    await page.goto(`/crm/${org.slug}/tab/Leads/create`);
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(
      page.getByRole("heading", { name: "Müşteri Adayı Oluştur", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "İptal", exact: true })).toBeVisible();
    const saveButton = page.getByRole("button", { name: "Kaydet", exact: true });
    await expect(saveButton).toBeVisible();
    await saveButton.click();
    await expect(page.getByText(/boş olamaz\./i).first()).toBeVisible();

    await expect(page.getByRole("button", { name: "Sayfa Tasarımını Düzenle" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Müşteri Adayı Resmi" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("leads-form-tr.png") });

    // 3. Leads detail view
    await page.goto(`/crm/${org.slug}/tab/Leads/list`);
    await expect(page.getByRole("table", { name: /Records|Kayıtlar/i })).toBeVisible();
    const firstRowLink = page.locator("table tbody tr").first().getByRole("link").first();
    await firstRowLink.click();
    await expect(page.locator("[data-record-frame]")).toBeVisible();
    await expect(page.getByRole("tab", { name: "Genel Bakış" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Zaman Çizelgesi" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Geri", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Notlar", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Eklentiler", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Açık Aktiviteler", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Kapalı Aktiviteler", exact: true })).toBeVisible();

    await expect(
      page.getByRole("button", { name: "E-posta Gönder", exact: true }).first(),
    ).toBeVisible();
    await expect(page.locator(".detail-last-update--tab-row")).toContainText("Son Güncelleme");
    await page.screenshot({ path: testInfo.outputPath("leads-detail-tr.png") });
    await page.getByRole("tab", { name: "Zaman Çizelgesi", exact: true }).click();
    await expect(page.getByRole("tab", { name: "Geçmiş", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Zaman Çizelgesi Geçmişi" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("leads-timeline-tr.png") });

    // 4. Empty states and localized module controls for later modules
    await page.goto(`/crm/${org.slug}/tab/Campaigns/list`);
    await expect(page.getByRole("link", { name: "Kampanya Oluştur", exact: true })).toBeVisible();
    await expect(
      page.getByRole("columnheader", { name: "Kampanya Adı", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "İlk harfe göre filtrele" }).click();
    await page.getByRole("option", { name: "Z", exact: true }).click();
    await expect(page.getByText("Hiçbir Kampanyalar bulunamadı.")).toBeVisible();

    await page.goto(`/crm/${org.slug}/tab/Cases/list`);
    await expect(
      page.getByRole("link", { name: "Servis Dosyası Oluştur", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "İlk harfe göre filtrele" }).click();
    await page.getByRole("option", { name: "Z", exact: true }).click();
    await expect(page.getByText("Hiçbir Servis Dosyaları bulunamadı.")).toBeVisible();

    await page.goto(`/crm/${org.slug}/tab/Solutions/list`);
    await expect(page.getByRole("link", { name: "Çözüm Oluştur", exact: true })).toBeVisible();
    await expect(
      page.getByRole("columnheader", { name: "Çözüm Başlığı", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "İlk harfe göre filtrele" }).click();
    await page.getByRole("option", { name: "Z", exact: true }).click();
    await expect(page.getByText("Hiçbir Çözümler bulunamadı.")).toBeVisible();
  });

  test("renders remaining Phase 1 screens in Turkish", async ({ page, pageErrors }) => {
    await signUpNewUser(page);
    const org = await createOrganization(page);

    // Switch user interface language to Turkish in personal settings
    await page.goto(`/crm/${org.slug}/settings/personal-settings`);
    await page.getByRole("button", { name: "Edit locale information" }).click();
    await page.getByLabel("Language", { exact: true }).selectOption("tr");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");

    await page.goto(`/crm/${org.slug}`);
    await expect(page.getByTestId("home-canvas")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ana Sayfa", exact: true })).toBeVisible();

    // 1. Documents
    await page.goto(`/crm/${org.slug}/tab/Documents`);
    await expect(page.getByText("Ekip Klasörleri")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ayrıntılar" })).toBeVisible();

    // 2. Email & Calendar
    await page.goto(`/crm/${org.slug}/tab/Emails`);
    await expect(page.getByRole("button", { name: "Oluştur" })).toBeVisible();

    await page.goto(`/crm/${org.slug}/calendar?view=month`);
    const today = page.getByRole("button", { name: "Bugün", exact: true });
    await expect(today).toHaveCount(0);
    await page
      .locator(".calendar-date-navigation")
      .getByRole("button", { name: "Önceki ay", exact: true })
      .click();
    await expect(today).toBeVisible();
    await today.click();
    await expect(today).toHaveCount(0);

    // 3. Setup (Customization)
    await page.goto(`/crm/${org.slug}/settings`);
    await expect(
      page.getByRole("main").getByRole("heading", { name: "Ayarlar", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Modüller ve Alanlar" })).toBeVisible();

    // 4. Automation (Workflow Rules)
    await page.goto(`/crm/${org.slug}/settings/workflow-rules`);
    await expect(page.getByRole("heading", { name: "İş Akışı Kuralları" })).toBeVisible();

    await page.goto(`/crm/${org.slug}/tab/Reports`);
    await expect(page.getByRole("button", { name: "Tüm Raporlar" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Rapor Adı" })).toBeVisible();

    await page.goto(`/crm/${org.slug}/tab/Dashboards`);
    await expect(page.getByRole("combobox", { name: "Pano listesi" })).toHaveValue("all");
    await expect(page.getByRole("option", { name: "Tümü" })).toBeAttached();
    await expect(page.getByText("MÜŞTERİ ADAYLARI BU AY")).toBeVisible();

    // 6. Workqueue
    await page.goto(`/crm/${org.slug}/workqueue`);
    await expect(page.getByRole("heading", { name: "Benim İş Kuyruğu" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Görevler" })).toBeVisible();

    await page.getByRole("button", { name: "Başlayın", exact: true }).click();
    await expect(page.getByRole("button", { name: "Kişiler kuyruğu ekle" })).toBeVisible();
    await page.getByRole("button", { name: "Kuyruğu özelleştir" }).click();
    const customize = page.getByRole("dialog", { name: /^Sırayı Yönet/ });
    await expect(customize).toBeVisible();
    await customize.getByRole("button", { name: "İptal" }).click();
    await expect(page.getByText("Bu işlem kullanılamıyor.", { exact: true })).toBeHidden();

    // An unknown visit is a real 404 inside the shell, in the user's language.
    const missing = await page.goto(`/crm/${org.slug}/tab/Visits/missing-visit`);
    expect(missing?.status()).toBe(404);
    await expect(
      page.getByRole("banner").getByRole("heading", { name: "Sayfa bulunamadı", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("İstenen sayfa bulunamadı.", { exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Ana gezinme" })).toBeVisible();
    ignoreFailedResponses(pageErrors, [404]);

    // 7. Visits & Social
    await page.goto(`/crm/${org.slug}/tab/Visits`);
    await expect(page.getByRole("heading", { name: "Ziyaretçi İzleme" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Başlarken" })).toBeVisible();

    await page.goto(`/crm/${org.slug}/tab/Social`);
    await expect(page.getByRole("button", { name: "Başlayalım" })).toBeVisible();
  });
});
