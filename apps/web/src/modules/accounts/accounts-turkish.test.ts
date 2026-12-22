import { expect, test } from "vitest";
import { translator } from "@/i18n/catalogs";
import { accountsDetailTexts } from "./accounts-detail-texts";
import { createAccountsRelatedLists } from "./accounts-related-lists";

const tr = translator("tr");

test("builds the account detail menu, rail and timeline in Turkish", () => {
  const texts = accountsDetailTexts(tr);
  const labels = texts
    .moreOptions({ onClone: () => {}, onDelete: () => {} })
    .flatMap((group) => group.items.map((item) => item.label));
  expect(labels).toContain("Firma Detaylarını Düzenle");
  expect(texts.relatedListRail?.linksGroup?.addLink.label).toBe("Bağlantı Ekle");
  expect(texts.timeline.upcomingAutomatedActions?.label).toBe("Göster Yaklaşan Otomatik Eylemler");
});

test("builds the account related lists in Turkish", () => {
  const contacts = createAccountsRelatedLists({ t: tr }).find((list) => list.id === "contacts");
  expect(contacts?.upperControls?.map((control) => control.label)).toContain("Hiyerarşi Görünümü");
  expect(contacts?.tableColumns?.[0]?.label).toBe("Kişi Adı");
});
