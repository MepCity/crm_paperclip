import { expect, test } from "vitest";
import { translator } from "./catalogs";
import { withModuleNames } from "./module-names";
import { builtInViewLabel } from "./record-labels";

test("translates built-in view names and preserves user-created names", () => {
  const t = translator("tr");
  expect(
    builtInViewLabel(
      { name: "All Leads", systemDefined: true, isDefault: true },
      "Leads",
      "Müşteri Adayları",
      t,
    ),
  ).toBe("Tüm Müşteri Adayları");
  expect(
    builtInViewLabel(
      { name: "All Leads", systemDefined: false, isDefault: false },
      "Leads",
      "Müşteri Adayları",
      t,
    ),
  ).toBe("All Leads");
  expect(
    builtInViewLabel(
      { name: "All Leads", systemDefined: false, isDefault: true },
      "Leads",
      "Müşteri Adayları",
      t,
    ),
  ).toBe("All Leads");
  expect(
    builtInViewLabel(
      { name: "My Contacts", systemDefined: true, isDefault: false },
      "Contacts",
      "Kişiler",
      t,
    ),
  ).toBe("Bana Ait Kişiler");
});

test("translates a starter view until somebody renames it", () => {
  const t = translator("tr");
  const view = { id: "junk-leads", systemDefined: false, isDefault: false };
  const text = (name: string) =>
    builtInViewLabel({ ...view, name }, "Leads", "Müşteri Adayları", t);
  expect(text("Junk Leads")).toBe("Geçersiz Müşteri Adayları");
  expect(text("Bad ones")).toBe("Bad ones");
});

test.each([
  ["Campaigns", "Kampanyalar", "My Active Campaigns", "Bana Ait Aktif Kampanyalar"],
  ["Campaigns", "Kampanyalar", "Unread Campaigns", "Görüntülenmemiş Kampanyalar"],
  ["Cases", "Servis Dosyaları", "Open Cases", "Açık Servis Dosyaları"],
  ["Cases", "Servis Dosyaları", "Escalated Cases", "Eskale Edilmiş Servis Dosyaları"],
  ["Cases", "Servis Dosyaları", "Today's Cases", "Bugünün Servis Dosyaları"],
  ["Solutions", "Çözümler", "Unread Solutions", "Görüntülenmemiş Çözümler"],
])(
  "translates the system view %s / %s / %s and preserves identical custom names",
  (module, plural, name, expected) => {
    const view = { name, systemDefined: true, isDefault: false };
    expect(builtInViewLabel(view, module, plural, translator("tr"))).toBe(expected);
    expect(builtInViewLabel(view, module, module, translator("en"))).toBe(name);
    expect(
      builtInViewLabel({ ...view, systemDefined: false }, module, plural, translator("tr")),
    ).toBe(name);
  },
);

test("names the ready views of shared records in every module", () => {
  const view = { systemDefined: true, isDefault: false };
  const name = (id: string, language: "en" | "tr", plural: string) =>
    builtInViewLabel({ ...view, id, name: "x" }, "Leads", plural, translator(language));
  expect(name("shared-by-me-leads", "tr", "Müşteri Adayları")).toBe(
    "Müşteri Adayları Benim Paylaştıklarım",
  );
  expect(name("shared-to-me-leads", "tr", "Müşteri Adayları")).toBe(
    "Müşteri Adayları Benimle Paylaşılan",
  );
  expect(name("shared-to-me-leads", "en", "Leads")).toBe("Leads Shared to Me");
});

test.each([
  ["Tasks", "Görevler", "My Tasks", "Benim Görevlerim"],
  ["Tasks", "Görevler", "Today's Tasks", "Bugünün Görevleri"],
  ["Tasks", "Görevler", "My Overdue Tasks", "Süresi Geçmiş Görevlerim"],
  ["Calls", "Aramalar", "My Calls", "Benim Aramalarım"],
  ["Leads", "Müşteri Adayları", "Unread Leads", "Açılmamış Müşteri Adayları"],
  ["Contacts", "Kişiler", "Unread Contacts", "Görüntülenmemiş Kişiler"],
])("uses the wording of the reference for %s / %s / %s", (module, plural, name, expected) => {
  const view = { name, systemDefined: true, isDefault: false };
  expect(builtInViewLabel(view, module, plural, translator("tr"))).toBe(expected);
  expect(builtInViewLabel(view, module, module, translator("en"))).toBe(name);
});

test("words the views a person shared by module", () => {
  const view = { id: "shared-by-me-contacts", name: "x", systemDefined: true, isDefault: false };
  expect(builtInViewLabel(view, "Contacts", "Kişiler", translator("tr"))).toBe(
    "Kişiler Tarafımdan Paylaşılan",
  );
});

test("a ready view follows the name an organization gave the module", () => {
  const view = { name: "My Tasks", systemDefined: true, isDefault: false };
  const named = (language: "tr" | "en", plural: string) =>
    withModuleNames(translator(language), { Tasks: { singular: plural, plural } });
  expect(builtInViewLabel(view, "Tasks", "İşler", named("tr", "İşler"))).toBe("Bana Ait İşler");
  expect(builtInViewLabel(view, "Tasks", "Jobs", named("en", "Jobs"))).toBe("My Jobs");
  const overdue = { ...view, name: "Overdue Tasks" };
  expect(builtInViewLabel(overdue, "Tasks", "İşler", translator("tr"))).toBe(
    "Son Tarihi Geçmiş Görevler",
  );
});
