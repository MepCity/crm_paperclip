import { expect, test } from "vitest";
import { translator } from "@/i18n/catalogs";
import { dealsDetailTexts } from "./deals-detail-texts";
import { createDealsRelatedLists } from "./deals-related-lists";

const tr = translator("tr");

test("builds the deal detail menu, rail and timeline in Turkish", () => {
  const texts = dealsDetailTexts(tr);
  expect(texts.headerCommands?.[0]?.label).toBe("E-posta Gönder");
  const labels = texts
    .moreOptions({ onClone: () => {}, onDelete: () => {} })
    .flatMap((group) => group.items.map((item) => item.label));
  expect(labels).toContain("Satış Fırsatı Detaylarını Düzenle");
  expect(texts.relatedListRail?.organizeAriaLabel).toBe("Satış Fırsatı Detaylarını Düzenle");
});

test("builds the deal contact roles and stage history cards in Turkish", () => {
  const lists = createDealsRelatedLists({ t: tr });
  const roles = lists.find((list) => list.id === "contact-roles");
  expect(roles?.upperControls?.map((control) => control.label)).toEqual([
    "Kişiler Rolleri Ekle",
    "Tümünü Düzenle",
    "Özelleştir",
  ]);
  expect(roles?.tableColumns?.map((column) => column.label)).toContain("Rol Adı");
  const history = lists.find((list) => list.id === "stage-history");
  expect(history?.tableColumns?.[0]?.label).toBe("Aşama");
});
