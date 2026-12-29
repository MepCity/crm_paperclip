import { randomUUID } from "node:crypto";
import { ConflictError } from "@crm/core/errors";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { translator } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { createMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { leadsScreenDefinition } from "@/modules/leads/definition";
import { getModuleScreens } from "@/modules/registry";
import { standardLists } from "@/modules/standard-lists";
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

test("prints once every related list is there, and says so when one cannot be loaded", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        connected: true,
        records: [],
        total: 0,
        moreRecords: false,
        data: [],
        widgets: [],
        templates: [],
        enrollments: [],
        submissions: [],
      }),
    ),
  );
  const print = vi.fn();
  vi.stubGlobal("print", print);
  window.history.replaceState(null, "", "/crm/preview/tab/Accounts/1/print?pdf=1");
  const definition = getModuleScreens().find(({ apiName }) => apiName === "Accounts");
  if (!definition) throw new Error("Missing Accounts screen");
  const fixture = createFixtureRecordService({
    ...{ orgId: randomUUID(), orgSlug: "preview", orgName: "Preview" },
    ...{ userId: "member", role: "admin" as const },
  });
  const account = await fixture.create("Accounts", { Account_Name: "Print sample" });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  let answer = (_failure?: Error) => {};
  const slow = new Promise<void>((resolve, reject) => {
    answer = (failure) => (failure ? reject(failure) : resolve());
  });
  const show = () =>
    render(
      <LanguageProvider language="en">
        <ApiProvider
          orgSlug="preview"
          service={{
            ...service,
            list: async (module, query) => {
              if (module === "Contacts") await slow;
              return service.list(module, query);
            },
          }}
        >
          <RecordPrintScreen orgSlug="preview" recordId={account.id} definition={definition} pdf />
        </ApiProvider>
      </LanguageProvider>,
    );
  try {
    show();
    const button = async () =>
      (await screen.findByRole("button", { name: "Print" })) as HTMLButtonElement;
    expect((await button()).disabled).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(print).not.toHaveBeenCalled();
    answer(new ConflictError("Changed."));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Unable to load records."),
    );
    expect((await button()).disabled).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(print).not.toHaveBeenCalled();
    cleanup();
    service.list = fixture.list;
    slow.catch(() => {});
    render(
      <LanguageProvider language="en">
        <ApiProvider orgSlug="preview" service={service}>
          <RecordPrintScreen orgSlug="preview" recordId={account.id} definition={definition} pdf />
        </ApiProvider>
      </LanguageProvider>,
    );
    await waitFor(() => expect(print).toHaveBeenCalledOnce(), { timeout: 5000 });
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    window.history.replaceState(null, "", "/");
  }
});

test.each(getModuleScreens())("translates the print headings in $apiName", async (definition) => {
  const fixture = createFixtureRecordService({
    orgId: randomUUID(),
    orgSlug: "preview",
    orgName: "Preview",
    userId: "member",
    role: "admin",
  });
  const module = await fixture.getModule(definition.apiName);
  const record = { id: "1", fields: {} };
  const service = {
    ...createClientRecordService(fixture, { listUsers: async () => [] }),
    get: async () => record,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ data: [], widgets: [], templates: [], enrollments: [], submissions: [] }),
    ),
  );
  render(
    <LanguageProvider language="tr">
      <ApiProvider orgSlug="preview" service={service}>
        <RecordPrintScreen orgSlug="preview" recordId={record.id} definition={definition} />
      </ApiProvider>
    </LanguageProvider>,
  );

  expect(await screen.findByRole("heading", { name: "Baskı Önizleme" })).toBeDefined();
  const paper = screen.getByRole("article");
  const adapter = createMetadataDisplayAdapter(translator("tr"), "tr");
  const headings = within(paper).getAllByRole("heading");
  for (const section of definition.detail.sections(module, record)) {
    const name = adapter.getLayoutSectionLabel(module.apiName, section.title);
    if (name !== section.title)
      expect(headings.map((heading) => heading.textContent)).not.toContain(section.title);
  }
  for (const list of standardLists(module.apiName)) {
    const name = adapter.getRelatedListTitle(list.id, list.title);
    const card = paper.querySelector<HTMLElement>(`[data-related-card="${list.id}"]`);
    if (card && name !== list.title && !list.typedTitle) {
      const title = within(card).getAllByRole("heading")[0];
      expect(title?.textContent).toBe(name);
    }
    if (list.id === "connected-records")
      expect(within(paper).getByRole("heading", { name: "Bağlı Kayıtlar" })).toBeDefined();
    if (list.subtabRowEndControl?.id === "sent-mail-source")
      expect(within(paper).getByRole("button", { name: "Gönderilen" })).toBeDefined();
  }
});
