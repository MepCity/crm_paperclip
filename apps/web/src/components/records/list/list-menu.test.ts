import { expect, it } from "vitest";
import { type MessageKey, translator } from "@/i18n/catalogs";
import { createMenuOf, listMenu, listMenuOf } from "./list-menu";

const MASS = "mass-transfer mass-delete mass-update";
const END = "client-script export | sheet print";

it.each([
  ["Leads", `${MASS} mass-convert tags drafts mass-email approve deduplicate campaigns ${END}`],
  ["Contacts", `${MASS} tags drafts mass-email approve deduplicate campaigns ${END}`],
  ["Accounts", `${MASS} tags drafts deduplicate ${END}`],
  ["Deals", `${MASS} tags drafts mass-email deduplicate ${END}`],
  ["Campaigns", `${MASS} tags drafts ${END}`],
  ["Tasks", `${MASS} tags client-script export | print`],
  ["Events", `${MASS} tags client-script export | print`],
  ["Calls", `${MASS} tags client-script export | print`],
  ["Products", `${MASS} tags reorder-purchase ${END}`],
  ["Quotes", "tags drafts client-script export print"],
  ["Sales_Orders", "tags drafts client-script export print"],
  ["Purchase_Orders", "tags drafts client-script export print"],
  ["Invoices", "tags drafts client-script export print"],
  ["Vendors", `${MASS} tags reorder-purchase drafts mass-email approve deduplicate ${END}`],
  ["Price_Books", `${MASS} tags drafts ${END}`],
  ["Cases", `${MASS} tags drafts mass-email approve ${END}`],
  ["Solutions", `${MASS} tags drafts ${END}`],
  ["Services__s", "mass-delete tags export | print"],
  ["Appointments__s", "mass-delete tags export | print"],
  ["CustomModule1", `${MASS} tags drafts mass-email approve deduplicate ${END}`],
] as const)("%s has the rows of the reference, in its order", (module, rows) => {
  expect(listMenuOf(module).join(" ")).toBe(rows);
});

it.each([
  ["Leads", "create-from-image import import-notes facebook-sync linkedin-sync tiktok-sync"],
  ["Contacts", "create-from-image import import-notes"],
  ["Campaigns", "import import-notes"],
  ["Tasks", "import import-notes"],
  ["Events", "import import-notes"],
  ["Calls", "import import-notes"],
  ["Quotes", "create-from-image import import-line-items import-notes"],
  ["Services__s", ""],
  ["CustomModule1", "create-from-image import import-notes"],
] as const)("%s offers other ways to create", (module, rows) => {
  expect(createMenuOf(module).join(" ")).toBe(rows);
});

const labels = (language: "en" | "tr", module: "Leads" | "Quotes" | "Cases" | "Services__s") => {
  const t = translator(language);
  return listMenu(module, t(`metadata.modules.${module}.plural` as MessageKey), t);
};

it("names the rows as the reference does", () => {
  expect(labels("tr", "Leads").map(({ label }) => label)).toEqual([
    "Toplu Aktar",
    "Toplu Sil",
    "Toplu Güncelleştir",
    "Toplu Dönüştürme",
    "Etiketleri Yönet",
    "Taslaklar",
    "Toplu E-posta",
    "Müşteri Adayları: Onayla",
    "Müşteri Adayları Tekrarlananları Bul ve Düzelt",
    "Şuraya ekle: Kampanyalar",
    "İstemci Komut Dosyası Oluştur",
    "Dışa Aktar Müşteri Adayları",
    "Sheet Görünümü",
    "Yazıcı Görünümü",
  ]);
  expect(labels("en", "Cases").map(({ label }) => label)).toEqual([
    "Mass Transfer",
    "Mass Delete",
    "Mass Update",
    "Manage Tags",
    "Drafts",
    "Mass Email",
    "Approve Cases",
    "Create Client Script",
    "Export Cases",
    "Sheet View",
    "Print View",
  ]);
});

it("draws the line under Export and the sparkle on the newer tools", () => {
  const leads = labels("en", "Leads");
  expect(leads.filter((row) => row.separatorBefore).map(({ id }) => id)).toEqual(["sheet"]);
  expect(leads.filter((row) => row.accent).map(({ id }) => id)).toEqual(["client-script", "print"]);
  const quotes = labels("en", "Quotes");
  expect(quotes.some((row) => row.separatorBefore)).toBe(false);
  expect(quotes.filter((row) => row.accent).map(({ id }) => id)).toEqual(["client-script"]);
});

it("leaves the tools of the table out on a board", () => {
  const rows = listMenu("Deals", "Deals", translator("en"), false, true);
  expect(rows.map(({ id }) => id).join(" ")).toBe(
    `${MASS} tags drafts mass-email deduplicate export`,
  );
});

it("keeps drafts in reach where the menu has no row for them", () => {
  const t = translator("en");
  const ids = (module: "Products" | "Services__s", hasDrafts: boolean) =>
    listMenu(module, "", t, hasDrafts).map(({ id }) => id);
  expect(ids("Products", false)).not.toContain("drafts");
  expect(ids("Products", true).slice(4, 7)).toEqual([
    "reorder-purchase",
    "drafts",
    "client-script",
  ]);
  expect(ids("Services__s", true)).toEqual(["mass-delete", "tags", "drafts", "export", "print"]);
});
