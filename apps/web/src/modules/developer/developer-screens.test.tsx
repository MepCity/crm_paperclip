import type { ApiUsage } from "@crm/core/api-usage";
import type { Connection } from "@crm/core/connections/model";
import type { StoredQuery } from "@crm/core/queries/model";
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

const { router, connections, queries } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() },
  connections: {
    saveConnection: vi.fn(),
    removeConnection: vi.fn(),
    testConnection: vi.fn(),
    loadConnectionUses: vi.fn(),
  },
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

it("adds up the calls of the REST API", async () => {
  const row = { method: "GET", route: "/crm/v2.2/{module}/{recordId}", failed: 0 };
  const usage: ApiUsage = {
    hours: [
      { hour: "2026-12-01T08:00:00.000Z", done: 0, failed: 0 },
      { hour: "2026-12-01T09:00:00.000Z", done: 1_200, failed: 3 },
    ],
    rows: [
      { ...row, module: "Leads", userId: "ada", done: 1_000 },
      { ...row, module: "Contacts", userId: "gone", done: 200, failed: 3 },
    ],
  };
  show(
    <ApiScreen
      orgSlug="acme"
      tab="usage"
      span="day"
      usage={usage}
      days={7}
      users={users}
      modules={["Leads"]}
      module="Leads"
      fields={[]}
      calls={[]}
    />,
  );
  const table = (name: string) => within(screen.getByRole("region", { name }));
  expect(table("API Kullanım Deseni").getAllByRole("listitem")).toHaveLength(1);
  expect(table("Sürümler").getByText("1.203")).toBeTruthy();
  expect(table("Modüle Göre Krediler").getByText("Müşteri Adayları")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Tablo" }));
  expect(screen.getByRole("cell", { name: "Ada" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Sürümler" })).toBeNull();
});

it("lists the parts without records and marks modules made here among the API names", async () => {
  show(
    <ApiScreen
      orgSlug="acme"
      tab="names"
      span="day"
      usage={null}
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
