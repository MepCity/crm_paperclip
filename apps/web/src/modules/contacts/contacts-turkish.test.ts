import { expect, test } from "vitest";
import { translator } from "@/i18n/catalogs";
import { contactsDetailTexts } from "./contacts-detail-texts";
import { createContactsRelatedLists } from "./contacts-related-lists";

const tr = translator("tr");

test("builds the contact detail menu, rail and timeline in Turkish", () => {
  const texts = contactsDetailTexts(tr);
  expect(texts.headerCommands?.[0]?.label).toBe("E-posta Gönder");
  const labels = texts
    .moreOptions({ onClone: () => {}, onDelete: () => {} })
    .flatMap((group) => group.items.map((item) => item.label));
  expect(labels).toContain("Kişi Detaylarını Düzenle");
  expect(texts.relatedListRail?.organizeAriaLabel).toBe("Kişi Detaylarını Düzenle");
  expect(texts.timeline.subtabs.map((tab) => tab.label)).toEqual(["Geçmiş", "Etkileşimler"]);
});

test("builds the contact related lists in Turkish", () => {
  const lists = createContactsRelatedLists({}, {}, tr);
  expect(lists.find((list) => list.id === "reporting-contacts")?.title).toBe("Kişiler Raporlama");
  expect(lists.find((list) => list.id === "notes")?.emptyStateText).toBe("Kayıt bulunamadı");
});
