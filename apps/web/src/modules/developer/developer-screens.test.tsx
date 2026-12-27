import type { ApiUsage } from "@crm/core/api-usage";
import type { Connection } from "@crm/core/connections/model";
import type { StoredQuery } from "@crm/core/queries/model";
import type { FieldDefinition } from "@crm/core/records";
import { ADDRESS_PART_ORDER, addressPartName } from "@crm/core/records";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ApiScreen } from "./api-screen";
import { ConnectionsScreen } from "./connections-screen";
import { QueryEditor } from "./query-editor";
import { QueryList } from "./query-list";

const { router, connections, notices, queries, renameApiField } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() },
  connections: {
    saveConnection: vi.fn(),
    removeConnection: vi.fn(),
    testConnection: vi.fn(),
    loadConnectionUses: vi.fn(),
  },
  notices: { saveApiNotices: vi.fn() },
  renameApiField: vi.fn(),
  queries: {
    saveQuery: vi.fn(),
    removeQuery: vi.fn(),
    testQuery: vi.fn(),
    loadModuleFields: vi.fn(),
    loadQueryUses: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./connection-actions", () => connections);
vi.mock("./api-notice-actions", () => notices);
vi.mock("./api-name-actions", () => ({ renameApiField }));
vi.mock("./query-actions", () => queries);

const show = (ui: ReactElement, language: "tr" | "en" = "tr") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider
        format={{ ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: ".", language }}
      >
        {ui}
      </FormatProvider>
    </LanguageProvider>,
  );
const users = [{ id: "ada", name: "Ada" }];
const stamp = { revision: 2, updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: "ada" };
const cargo: Connection = {
  ...stamp,
  id: "c",
  name: "Kargo",
  apiName: "Kargo",
  description: "",
  kind: "api_key",
  hosts: ["api.example.com"],
  placement: "header",
  keyName: "X-Api-Key",
  userName: "",
  active: true,
  lastUsedAt: null,
  lastStatus: null,
};

beforeEach(() => {
  connections.loadConnectionUses.mockResolvedValue({ ok: true, value: [] });
  queries.loadQueryUses.mockResolvedValue({ ok: true, value: [] });
  queries.loadModuleFields.mockResolvedValue({ ok: true, value: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("changes a connection without its secret and says when it must be typed again", async () => {
  const user = userEvent.setup();
  connections.saveConnection.mockResolvedValue({
    ok: false,
    message: "x",
    fields: { secret: ["reenter"] },
  });
  show(<ConnectionsScreen orgSlug="acme" connections={[cargo]} users={users} ready />);
  await user.click(screen.getByRole("button", { name: "Kargo için diğer işlemler" }));
  await user.click(screen.getByRole("menuitem", { name: "Düzenle" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByLabelText<HTMLInputElement>("API anahtarı").value).toBe("");
  expect(dialog.getByRole<HTMLOptionElement>("option", { name: /OAuth 2\.0/ }).disabled).toBe(true);
  await user.type(dialog.getByLabelText("İzin verilen sunucular"), "\nb.example.com");
  await user.click(dialog.getByRole("button", { name: "Kaydet" }));
  await waitFor(() =>
    expect(connections.saveConnection).toHaveBeenCalledWith(
      "acme",
      expect.objectContaining({ hosts: ["api.example.com", "b.example.com"], secret: "" }),
      cargo,
    ),
  );
  expect((await dialog.findByRole("alert")).textContent).toContain("yeniden yazın");
});

it("warns when the server cannot keep secrets", () => {
  show(<ConnectionsScreen orgSlug="acme" connections={[]} users={users} ready={false} />, "en");
  expect(screen.getByRole("alert").textContent).toContain("SECRET_BOX_KEYS");
  expect(screen.getByText("There are no connections yet.")).toBeTruthy();
});

it("searches and filters connection cards while keeping their details and actions available", async () => {
  const user = userEvent.setup();
  const inactive = { ...cargo, id: "archived", name: "Archive", active: false };
  show(
    <ConnectionsScreen orgSlug="acme" connections={[cargo, inactive]} users={users} ready />,
    "en",
  );
  const search = screen.getByRole("button", { name: "Search" });
  await user.click(search);
  const field = screen.getByRole("searchbox", { name: "Search" });
  expect(document.activeElement).toBe(field);
  await user.type(field, "archive");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect(screen.queryByRole("button", { name: "More actions for Kargo" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Filter by status" }));
  await user.click(screen.getByRole("menuitemradio", { name: "Connected" }));
  expect(screen.getByText("No connection matches.")).toBeTruthy();
  await user.click(search);
  await user.clear(screen.getByRole("searchbox", { name: "Search" }));
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "More actions for Kargo" }));
  await user.click(screen.getByRole("menuitem", { name: "Details" }));
  const details = within(screen.getByRole("dialog", { name: "Kargo" }));
  expect(details.getByText("api.example.com")).toBeTruthy();
  expect(details.getByText("API key")).toBeTruthy();
  expect(details.getByText("Never used")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("asks for the values of a query and shows its rows", async () => {
  const user = userEvent.setup();
  const stored: StoredQuery = {
    ...stamp,
    id: "q",
    name: "Şehre göre",
    apiName: "By_City",
    description: "",
    text: "select Last_Name, COUNT(id) from Leads where City = {{city}} group by Last_Name",
  };
  queries.testQuery.mockResolvedValue({
    ok: true,
    value: {
      columns: [
        { key: "Last_Name", field: null },
        { key: "COUNT(id)", field: null },
      ],
      rows: [["Yılmaz", 4]],
      more: false,
      milliseconds: 3,
    },
  });
  show(<QueryEditor orgSlug="acme" stored={stored} users={users} modules={["Leads"]} />);
  await user.type(screen.getByLabelText("city"), "İzmir");
  await user.click(screen.getByRole("button", { name: "Sorguyu dene" }));
  expect(queries.testQuery).toHaveBeenCalledWith("acme", stored.text, { city: "İzmir" });
  expect(await screen.findByText("Yılmaz")).toBeTruthy();
  expect(screen.getByText('crm.query("By_City", { city: … })')).toBeTruthy();
});

it("uses the query tabs as the title and opens the existing create dialog from the start page", async () => {
  show(<QueryList orgSlug="acme" queries={[]} users={[]} />);
  const current = screen.getByRole("link", { name: "Sorgular" });
  expect(current.getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Kaynaklar" }).getAttribute("href")).toContain(
    "?tab=sources",
  );
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Sorgu Oluştur" }));
  expect(screen.getByRole("dialog", { name: "Sorgu Oluştur" })).toBeTruthy();
});

it("adds up the calls of the REST API", async () => {
  const row = { method: "GET", route: "/crm/v2.2/{module}/{recordId}", failed: 0 };
  const usage: ApiUsage = {
    hours: [
      { hour: "2026-12-01T08:00:00.000Z", done: 0, failed: 0 },
      { hour: "2026-12-01T09:00:00.000Z", done: 1_221, failed: 3 },
    ],
    rows: [
      {
        ...row,
        applicationId: "crm",
        applicationName: "",
        module: "Leads",
        userId: "ada",
        done: 1_000,
      },
      {
        ...row,
        applicationId: "oauth:1",
        applicationName: "Connector",
        module: "Contacts",
        userId: "gone",
        done: 200,
        failed: 3,
      },
      {
        ...row,
        applicationId: "oauth:1",
        applicationName: "Connector",
        module: "Leads",
        userId: "ada",
        done: 12,
      },
      {
        ...row,
        route: "/crm/internal/functions/get",
        applicationId: "function:1",
        applicationName: "Sync leads",
        module: "Leads",
        userId: "ada",
        done: 5,
      },
      ...Array.from({ length: 4 }, (_, index) => ({
        ...row,
        applicationId: `widget:${index}`,
        applicationName: `Widget ${index}`,
        module: "",
        userId: "ada",
        done: 1,
      })),
    ],
  };
  show(
    <ApiScreen
      orgSlug="acme"
      tab="usage"
      span="day"
      usage={usage}
      credits={null}
      notices={null}
      days={7}
      users={users}
      modules={["Leads"]}
      module="Leads"
      fields={[]}
      calls={[]}
    />,
  );
  const table = (name: string) => within(screen.getByRole("region", { name }));
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(table("Kullanıcılara Göre Krediler").getByText("1.021")).toBeTruthy();
  expect(table("API Kullanım Deseni").getAllByRole("listitem")).toHaveLength(1);
  expect(table("Sürümler").getByText("1.219")).toBeTruthy();
  const apps = table("Uygulamalara Göre Krediler");
  expect(apps.getByText("CRM")).toBeTruthy();
  expect(apps.getAllByText("Connector")).toHaveLength(1);
  expect(apps.getByText("215")).toBeTruthy();
  expect(apps.getAllByRole("listitem")).toHaveLength(5);
  await userEvent.click(apps.getByRole("button", { name: "Tümünü görüntüle" }));
  expect(apps.getAllByRole("listitem")).toHaveLength(7);
  const functions = table("Kredi / İşlevlere Göre");
  expect(functions.getByText("Sync leads")).toBeTruthy();
  expect(table("Modüle Göre Krediler").getByText("Müşteri Adayları")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Tablo" }));
  expect(screen.getByRole("button", { name: "Tablo" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getAllByRole("cell", { name: "Ada" })).toHaveLength(2);
  expect(screen.queryByRole("region", { name: "Sürümler" })).toBeNull();
  expect(apps.getByRole("cell", { name: "Connector" })).toBeTruthy();
  const version = screen.getByRole("combobox", { name: "Sürüm" });
  await userEvent.selectOptions(version, "v2.2");
  expect(apps.queryByRole("cell", { name: "Sync leads" })).toBeNull();
  expect(functions.queryByRole("cell", { name: "5" })).toBeNull();
  await userEvent.selectOptions(version, "");
  expect(apps.getByRole("cell", { name: "Sync leads" })).toBeTruthy();
  expect(functions.getByRole("cell", { name: "5" })).toBeTruthy();
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Süre" }), "week");
  expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/api?tab=usage&span=week");
});

it("shows the actual credit limit and clamps the meter while retaining usage above the limit", () => {
  const row = {
    method: "GET",
    route: "/crm/v2.2/Leads",
    failed: 1,
    done: 14,
    applicationId: "crm",
    applicationName: "",
    module: "Leads",
    userId: "unknown",
  };
  show(
    <ApiScreen
      orgSlug="acme"
      tab="usage"
      span="day"
      usage={{ hours: [], rows: [row] }}
      credits={null}
      dailyCreditLimit={10}
      notices={null}
      days={7}
      users={[]}
      modules={[]}
      module=""
      fields={[]}
      calls={[]}
    />,
    "en",
  );
  const meter = screen.getByRole("progressbar", { name: "Total API Credits Consumed" });
  expect(meter.getAttribute("aria-valuemax")).toBe("10");
  expect(meter.getAttribute("aria-valuenow")).toBe("10");
  expect(meter.getAttribute("aria-valuetext")).toBe("150%");
  expect(screen.getByText("150%")).toBeTruthy();
  expect(screen.getByRole("definition").textContent).toBe("15");
});

it("lists the parts without records and marks modules made here among the API names", async () => {
  show(
    <ApiScreen
      orgSlug="acme"
      tab="names"
      span="day"
      usage={null}
      credits={null}
      notices={null}
      days={7}
      users={users}
      modules={["Leads", "CustomModule1"]}
      module=""
      fields={[]}
      calls={[]}
    />,
  );
  expect(screen.getByRole("row", { name: "Raporlar Reports" })).toBeTruthy();
  expect(screen.getAllByText("Özelleştirilmiş")).toHaveLength(1);
  await userEvent.type(screen.getByRole("searchbox"), "workq");
  expect(screen.getAllByRole("row")).toHaveLength(2);
});

it("lists the separate limits for ordinary and scheduled functions", () => {
  show(
    <ApiScreen
      orgSlug="acme"
      tab="limits"
      span="day"
      usage={null}
      credits={null}
      notices={null}
      days={7}
      users={[]}
      modules={[]}
      module=""
      fields={[]}
      calls={[]}
    />,
  );
  for (const [label, value] of [
    ["Zamanlama dışındaki işlev çalıştırması, düzenleyici testleri dahil (saniye)", "30"],
    ["Zamanlama dışındaki hesaplama süresi (saniye)", "10"],
    ["Zamanlama dışındaki işlev belleği (MB)", "64"],
    ["Zamanlama dışındaki istekler, yazma işlemleri dahil", "5.000"],
    ["Zamanlanmış işlev çalıştırması (dakika)", "15"],
    ["Zamanlanmış hesaplama süresi (saniye)", "120"],
    ["Zamanlanmış işlev belleği (MB)", "128"],
    ["Zamanlanmış istekler, yazma işlemleri dahil", "100.000"],
  ])
    expect(screen.getByRole("row", { name: `${label} ${value}` })).toBeTruthy();
});

it("configures credit notices with distinct thresholds and the enabling administrator", async () => {
  const user = userEvent.setup();
  notices.saveApiNotices.mockImplementation(async (_org: string, value: unknown) => ({
    ok: true,
    value,
  }));
  show(
    <ApiScreen
      orgSlug="acme"
      tab="usage"
      span="day"
      usage={{ hours: [], rows: [] }}
      credits={null}
      notices={{
        userId: "admin",
        settings: { enabled: false, thresholds: [80, 100], recipients: [] },
      }}
      days={7}
      users={[
        { id: "admin", name: "Administrator" },
        { id: "operator", name: "Operator" },
      ]}
      modules={[]}
      module=""
      fields={[]}
      calls={[]}
    />,
  );

  const open = () => user.click(screen.getByRole("button", { name: "Bildirimleri Yapılandır" }));
  await open();
  const dialog = within(await screen.findByRole("dialog", { name: "Bildirimleri Yapılandır" }));
  const on = dialog.getByRole<HTMLInputElement>("switch", {
    name: "Kredi bildirimlerini etkinleştir",
  });
  const admin = dialog.getByRole<HTMLInputElement>("checkbox", { name: "Administrator" });
  const save = dialog.getByRole("button", { name: "Kaydet" });
  expect(on.checked).toBe(false);
  expect(
    dialog.getByRole<HTMLInputElement>("spinbutton", { name: "Eşik 1 (%)" }).valueAsNumber,
  ).toBe(80);
  expect(
    dialog.getByRole<HTMLInputElement>("spinbutton", { name: "Eşik 2 (%)" }).valueAsNumber,
  ).toBe(100);
  expect(dialog.queryByText(/e-posta/i)).toBeNull();

  await user.click(on);
  expect(admin.checked).toBe(true);
  await user.click(dialog.getByRole("button", { name: "Eşik ekle" }));
  const third = dialog.getByRole("spinbutton", { name: "Eşik 3 (%)" });
  await user.type(third, "80");
  await user.click(save);
  expect(dialog.getByRole("alert").textContent).toContain("birbirinden farklı");
  expect(notices.saveApiNotices).not.toHaveBeenCalled();

  await user.clear(third);
  await user.type(third, "90");
  await user.click(admin);
  await user.click(save);
  expect(dialog.getByRole("alert").textContent).toContain("En az bir alıcı seçin.");
  await user.click(dialog.getByRole("checkbox", { name: "Operator" }));
  await user.click(save);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(notices.saveApiNotices).toHaveBeenCalledWith("acme", {
    enabled: true,
    thresholds: [80, 100, 90],
    recipients: ["operator"],
  });
  await open();
  expect(
    within(await screen.findByRole("dialog")).getByRole<HTMLInputElement>("switch").checked,
  ).toBe(true);
});

const nameField = {
  apiName: "Reference_Code",
  label: "Reference code",
  dataType: "text",
  id: "custom-reference",
  custom: true,
  unique: true,
  required: false,
  readOnly: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: false },
} as const;

const showNames = (
  language: "en" | "tr" = "en",
  fields: readonly (FieldDefinition & { id: string })[] = [
    nameField,
    { ...nameField, apiName: "Last_Name", id: "field:Last_Name", custom: false, unique: false },
  ],
) =>
  show(
    <ApiScreen
      orgSlug="example"
      tab="names"
      span="day"
      usage={null}
      credits={null}
      notices={null}
      days={7}
      users={[]}
      modules={["Leads"]}
      module="Leads"
      fields={fields}
      fieldRevision="v1:3"
      calls={[]}
    />,
    language,
  );

it("copies API names and confirms a custom name from its hover controls", async () => {
  const user = userEvent.setup();
  renameApiField.mockResolvedValue({ ok: true, value: { revision: "v1:4" } });
  showNames();
  const system = screen.getByRole("cell", { name: /Last_Name/ });
  await user.hover(system);
  expect(within(system).queryByRole("button", { name: /Edit/ })).toBeNull();
  await user.click(within(system).getByRole("button", { name: "Copy Last_Name" }));
  expect(await navigator.clipboard.readText()).toBe("Last_Name");
  expect(within(system).getByRole("status").textContent).toBe("Copied Last_Name");

  const cell = screen.getByRole("cell", { name: /Reference_Code/ });
  await user.hover(cell);
  await user.click(within(cell).getByRole("button", { name: "Edit Reference_Code" }));
  const edit = within(cell).getByRole<HTMLInputElement>("textbox", { name: "API Name" });
  expect([edit.selectionStart, edit.selectionEnd]).toEqual([0, "Reference_Code".length]);
  expect(within(cell).getByText(/it may affect existing integrations/)).toBeTruthy();
  await user.keyboard("External_Code");
  await user.click(within(cell).getByRole("button", { name: "Save" }));
  expect(renameApiField).toHaveBeenCalledWith(
    "example",
    "Leads",
    "v1:3",
    "custom-reference",
    "External_Code",
  );
  expect(await within(cell).findByText("External_Code")).toBeTruthy();
});

it("searches localized field types and supports keyboard save, retry and cancel", async () => {
  const user = userEvent.setup();
  renameApiField.mockResolvedValue({
    ok: false,
    message: "Bu API adı zaten kullanılıyor.",
    fields: {},
  });
  showNames("tr");
  expect(screen.getByRole("columnheader", { name: "Alan Etiketi" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Veri Tipi" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Özel Alan" })).toBeTruthy();
  const search = screen.getByRole("searchbox", { name: "Alanlar veya Veri Türleri Ara" });
  const uniqueType = screen.getByText(/\(Tekil\)/).textContent ?? "";
  await user.type(search, uniqueType.split(" (")[0] ?? "");
  const cell = screen.getByRole("cell", { name: /Reference_Code/ });
  expect(within(cell.parentElement as HTMLElement).getByText("Evet")).toBeTruthy();
  await user.type(search, " (Tekil)");
  expect(screen.queryByRole("cell", { name: /Last_Name/ })).toBeNull();
  await user.tab();
  await user.tab();
  expect(document.activeElement).toBe(within(cell).getByRole("button", { name: /kopyala/ }));
  await user.tab();
  const pencil = within(cell).getByRole("button", { name: /düzenle/ });
  expect(document.activeElement).toBe(pencil);
  await user.keyboard("{Enter}Taken{Enter}");
  expect((await within(cell).findByRole("alert")).textContent).toBe(
    "Bu API adı zaten kullanılıyor.",
  );
  const edit = within(cell).getByRole<HTMLInputElement>("textbox");
  expect(edit.value).toBe("Taken");
  expect(edit.getAttribute("aria-invalid")).toBe("true");
  await user.keyboard("{Escape}");
  expect(within(cell).queryByRole("textbox")).toBeNull();
  expect(document.activeElement).toBe(within(cell).getByRole("button", { name: /düzenle/ }));
  expect(renameApiField).toHaveBeenCalledTimes(1);
});

it("shows all address parts with copy controls and renames them through the parent pencil", async () => {
  const user = userEvent.setup();
  renameApiField.mockResolvedValue({ ok: true, value: { revision: "v1:4" } });
  const parent = {
    ...nameField,
    id: "site",
    apiName: "Site",
    label: "Site address",
    dataType: "address",
    unique: false,
    readOnly: true,
    massUpdate: false,
  } as const;
  const parts = ADDRESS_PART_ORDER.map((suffix) => ({
    ...nameField,
    id: `${parent.id}:${suffix}`,
    apiName: addressPartName(parent.apiName, suffix),
    label: suffix,
    addressPart: { parent: parent.apiName, suffix },
  }));
  showNames("en", [parent, ...parts]);
  expect(screen.getAllByRole("button", { name: /^Edit / })).toHaveLength(1);
  for (const { apiName } of parts)
    expect(screen.getByRole("button", { name: `Copy ${apiName}` })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Edit Site" }));
  await user.keyboard("Depot{Enter}");
  expect(renameApiField).toHaveBeenCalledWith("example", "Leads", "v1:3", "site", "Depot");
  expect(await screen.findByRole("button", { name: "Edit Depot" })).toBeTruthy();
  for (const suffix of ADDRESS_PART_ORDER) {
    expect(
      screen.getByRole("button", { name: `Copy ${addressPartName("Depot", suffix)}` }),
    ).toBeTruthy();
    expect(screen.queryByText(addressPartName("Site", suffix))).toBeNull();
  }
  expect(screen.getAllByRole("button", { name: /^Edit / })).toHaveLength(1);
});
