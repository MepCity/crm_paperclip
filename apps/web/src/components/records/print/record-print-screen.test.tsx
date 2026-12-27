import { randomUUID } from "node:crypto";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { leadsScreenDefinition } from "@/modules/leads/definition";
import { render } from "@/test/render";
import { RecordPrintScreen } from "./record-print-screen";

vi.mock("next/navigation", () => ({
  usePathname: () => "/crm/preview/tab/Leads/1/print",
  useRouter: () => ({ back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("prints the visible fields, blank values and audit dates with a separate paper area", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ data: [], enrollments: [], submissions: [], widgets: [] })),
  );
  const close = vi.fn();
  vi.stubGlobal("close", close);
  const fixture = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "preview",
    orgName: "Preview",
    userId: "member",
    role: "admin",
  });
  const lead = await fixture.create("Leads", { Last_Name: "Print sample", Company: "Example" });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [
      { userId: "member", name: "Record owner", email: "member@example.test" },
    ],
  });
  render(
    <LanguageProvider language="tr">
      <ApiProvider
        orgSlug="preview"
        service={{
          ...service,
          getModule: async (module) => {
            const result = await service.getModule(module);
            return {
              ...result,
              fields: result.fields.map((field) =>
                field.apiName === "Company"
                  ? { ...field, views: { ...field.views, view: false } }
                  : field,
              ),
            };
          },
          get: async (module, id) => {
            const record = await service.get(module, id);
            return {
              ...record,
              fields: {
                ...record.fields,
                Phone: null,
                Created_By: "member",
                Created_Time: "2026-03-01T22:30:00Z",
              },
            };
          },
        }}
      >
        <RecordPrintScreen
          orgSlug="preview"
          recordId={lead.id}
          definition={leadsScreenDefinition}
        />
      </ApiProvider>
    </LanguageProvider>,
  );

  expect(await screen.findByRole("heading", { name: "Baskı Önizleme" })).toBeTruthy();
  const chooser = screen.getByRole("combobox", { name: "Bir Şablon Kategorisi Seç" });
  expect(within(chooser).getByRole("option", { name: "Varsayılan Yazdırma Şablonu" })).toBeTruthy();
  const paper = screen.getByRole("article");
  expect(within(paper).getByRole("heading", { name: "Print sample" })).toBeTruthy();
  expect(within(paper).queryByText("Example")).toBeNull();
  const phone = within(paper).getByText("Telefon :");
  expect(phone.nextElementSibling?.textContent).toBe("");
  const creator = within(paper).getByText("Oluşturan :");
  const name = creator.nextElementSibling?.querySelector(".detail-field-value > span");
  const date = creator.nextElementSibling?.querySelector(".detail-audit-timestamp");
  expect(name?.textContent).toBe("Record owner");
  expect(date?.textContent).toMatch(/2026/);
  expect(name?.nextElementSibling).toBe(date);
  expect(within(paper).queryByRole("button", { name: "Yazdır" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "İptal" }));
  expect(close).toHaveBeenCalledOnce();
});
