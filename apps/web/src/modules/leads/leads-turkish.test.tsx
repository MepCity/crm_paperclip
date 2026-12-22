import type { FieldDefinition, RecordData } from "@crm/core/records";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { translator } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { LeadStatusRibbonSection } from "./lead-status-ribbon-section";
import { leadsDetailTexts } from "./leads-detail-texts";
import { createLeadsRelatedLists } from "./leads-related-lists";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/api/client/hooks", () => ({
  useUpdateRecord: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
afterEach(cleanup);

const tr = translator("tr");

test("builds the lead detail commands, menu, timeline and related lists in Turkish", () => {
  const texts = leadsDetailTexts(tr);
  const commands = texts.buildHeaderCommands?.({ id: "l1", fields: {} } as unknown as RecordData, {
    editHref: "/leads/l1/edit",
    save: async () => {},
    navigate: () => {},
    confirm: () => {},
  });
  expect(commands?.map((command) => command.label)).toEqual([
    "E-posta Gönder",
    "Dönüştür",
    "Düzenle",
  ]);
  const menu = texts.moreOptions({ onClone: () => {}, onDelete: () => {} });
  expect(menu.flatMap((group) => group.items.map((item) => item.label))).toContain("Kopyala");
  expect(texts.timeline.sources.map((option) => option.label)).toContain("Manuel");

  const lists = createLeadsRelatedLists({}, {}, tr);
  const emails = lists.find((list) => list.id === "emails");
  expect(emails?.title).toBe("E-postalar");
  expect(emails?.upperControls?.[0]?.label).toBe("E-posta Oluştur");
  expect(emails?.subtabs?.map((tab) => tab.label)).toEqual(["Postalar", "Taslaklar", "Zamanlandı"]);
});

test("renders the lead status ribbon labels in Turkish", () => {
  const field = {
    apiName: "Lead_Status",
    label: "Lead Status",
    dataType: "picklist",
    picklist: [{ storedValue: "Contacted", displayValue: "Contacted" }],
  } as unknown as FieldDefinition;
  render(
    <LanguageProvider language="tr">
      <LeadStatusRibbonSection
        module="Leads"
        recordId="l1"
        field={field}
        value="Contacted"
        onValueChange={() => {}}
      />
    </LanguageProvider>,
  );
  expect(screen.getByRole("button", { name: "Müşteri adayı durumunu seçin" })).toBeTruthy();
});
