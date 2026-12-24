import type { FieldValue, RecordData } from "@crm/core/records";
import { expect, test, vi } from "vitest";
import { translator } from "@/i18n/catalogs";
import { hasRecordFeed } from "./feeds/use-record-feed";
import {
  arrangeLists,
  LIST_LINKS,
  RECORD_PAGES,
  recordMoreMenu,
  recordPageOf,
} from "./record-page-table";
import { getModuleScreens, resolveModuleScreenByApiName } from "./registry";
import { standardLists } from "./standard-lists";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const modules = [...getModuleScreens().map(({ apiName }) => String(apiName)), "CustomModule1"];
const HANDLERS = {
  onEdit: () => {},
  onClone: () => {},
  onDelete: () => {},
  onFindMergeDuplicates: () => {},
  onPrintPreview: () => {},
  onExportPdf: () => {},
  onEnrollCadence: () => {},
};

function screenOf(module: string) {
  const screen = resolveModuleScreenByApiName(module);
  if (!screen) throw new Error(module);
  return screen;
}

test("every registered module has its row and no other module has one", () => {
  expect(Object.keys(RECORD_PAGES).sort()).toEqual(
    modules.filter((module) => module !== "CustomModule1").sort(),
  );
});

test.each(modules)("%s draws the menu of its row", (module) => {
  const drawn = screenOf(module).detail.moreOptions(HANDLERS);
  expect(drawn.map(({ items }) => items.map(({ id }) => id))).toEqual(
    recordMoreMenu(module, HANDLERS).map(({ items }) => items.map(({ id }) => id)),
  );
  // A row that merges duplicates needs a page that does it, and the other way round.
  expect(recordPageOf(module).menu.flat().includes("find-merge-duplicates")).toBe(
    Boolean(screenOf(module).merge),
  );
});

test.each(modules)("%s draws the lists of its row in that order", (module) => {
  const page = recordPageOf(module);
  const lists = standardLists(module);
  const always = lists.filter((list) => !list.onlyWhenUsed).map(({ id }) => id);
  expect(always).toEqual(page.lists.filter((id) => id !== "deal-team"));
  for (const id of page.hiddenLists ?? []) expect(lists.map((list) => list.id)).not.toContain(id);
  for (const id of Object.keys(LIST_LINKS[module] ?? {})) expect(page.lists).toContain(id);
});

test.each(modules)("%s has no other button than those of its row", (module) => {
  const { detail } = screenOf(module);
  const commandsOf = (fields: Record<string, FieldValue>) => {
    const record: RecordData = { id: "r1", fields };
    return detail.buildHeaderCommands
      ? detail.buildHeaderCommands(record, {
          editHref: "/edit",
          save: async () => {},
          navigate: () => {},
          confirm: () => {},
          convertTo: async () => "1",
          convertTargets: ["Sales_Orders", "Invoices"],
        } as never)
      : [...(detail.headerCommands ?? []), { id: "edit" }];
  };
  for (const { id } of [
    ...commandsOf({}),
    ...commandsOf({ Status: "Scheduled", Outgoing_Call_Status: "Scheduled" }),
  ])
    expect(recordPageOf(module).buttons).toContain(id);
});

test("no record page has a feed", () => {
  for (const module of modules) expect(hasRecordFeed(module)).toBe(false);
});

test("the menus say what the reference says", () => {
  const rows = (module: string, language: "en" | "tr") =>
    recordMoreMenu(module, HANDLERS, translator(language)).map(({ items }) =>
      items.map(({ label }) => label),
    );
  expect(rows("Accounts", "tr")).toEqual([
    ["Kopyala", "Paylaş", "Sil"],
    ["Baskı Önizleme", "Yinelenenleri Bul ve Birleştir", "Posta Birleştirme"],
    [
      "Kartviziti Özelleştir",
      "Firma Detaylarını Düzenle",
      "İlgili Listeyi Ekle",
      "Gözden Geçirme Geçmişi",
      "Kiosk Ekle",
      "Oluştur Düğmesi",
      "İstemci Komut Dosyası Oluştur",
    ],
  ]);
  expect(rows("Quotes", "tr")[1]).toEqual([
    "Baskı Önizleme",
    "PDF’e aktar",
    "E-posta Gönder",
    "Posta Birleştirme",
  ]);
  expect(rows("Events", "tr")).toEqual([
    ["Kopyala", "Paylaş", "Sil"],
    ["Baskı Önizleme", "Toplantı Kayıtlarını Dışa Aktar"],
    [
      "Kartviziti Özelleştir",
      "Toplantı Detaylarını Düzenle",
      "İlgili Listeyi Ekle",
      "Oluştur Düğmesi",
      "İstemci Komut Dosyası Oluştur",
    ],
  ]);
  expect(rows("Calls", "en")).toEqual([
    ["Edit", "Share", "Delete"],
    ["Print Preview", "Send Email"],
    [
      "Customize Business Card",
      "Organize Call Details",
      "Add Related List",
      "Create Button",
      "Create Client Script",
    ],
  ]);
  expect(rows("Products", "en")[1]).toEqual(["Print Preview"]);
});

test("a job the screen cannot do has no row, and the others call their handler", () => {
  const onClone = vi.fn();
  const items = recordMoreMenu("Leads", { onClone, onDelete: () => {} }).flatMap(
    (group) => group.items,
  );
  expect(items.map(({ id }) => id)).not.toContain("find-merge-duplicates");
  items.find(({ id }) => id === "clone")?.onAction?.();
  expect(onClone).toHaveBeenCalledOnce();
  expect(items.find(({ id }) => id === "enroll-cadence")?.laterModule).toBe("P3");
});

test("lists an organization adds come after those of the module", () => {
  const list = (id: string) =>
    ({ id, title: id, moduleKey: "M2", order: 0, targetId: id }) as const;
  expect(
    arrangeLists("Accounts", ["own", "cadences", "deals", "notes"].map(list)).map(({ id }) => id),
  ).toEqual(["notes", "deals", "own"]);
});
