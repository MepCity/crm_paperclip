import { createDashboardPort } from "@crm/core/dashboards";
import { createMemoryDashboardRepository } from "@crm/core/dashboards/memory";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { compareText } from "@crm/core/text";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { renderDashboard } from "@/lib/dashboards/dashboard-page";
import { findDashboard, listComponentRecords, listDashboards } from "@/lib/dashboards/dashboards";
import { FormatProvider } from "@/lib/format-context";
import { createReportBackend, type ReportBackend } from "@/modules/reports/test-backend";
import { readRecordsRequest } from "./paths";

// Only storage and sign-in are replaced; actions, permissions and the report engine are real.
const holder = vi.hoisted(() => ({ backend: null as unknown, repository: null as unknown }));
const backend = () => holder.backend as ReportBackend;
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => {
  const router = { push, refresh: vi.fn() };
  return { useRouter: () => router };
});
vi.mock("@/i18n/request", async () => {
  const { translator } = await import("@/i18n/catalogs");
  return { getUiTranslations: async () => translator("en") };
});
vi.mock("@/components/shell/page-title", () => ({ PageTitle: () => null }));
vi.mock("@/lib/session", () => ({ requireOrgContext: async () => backend().context() }));
vi.mock("@/lib/records", () => ({ getRecordService: () => backend().records() }));
vi.mock("@/lib/format-settings", () => ({
  loadOrganizationFormat: async () => ({ timeZone: "Europe/Istanbul" }),
  loadUserFormat: async () => ({ timeZone: "Europe/Istanbul" }),
}));
vi.mock("@/lib/definitions/ports", () => ({
  definitionPorts: async () => backend().ports,
  definitionMetadata: () => backend().customization,
}));
vi.mock("@crm/core/definitions/runtime", () => ({
  getPersistentDashboardPort: async (
    dependencies: Omit<Parameters<typeof createDashboardPort>[0], "repository">,
  ) =>
    createDashboardPort({
      ...dependencies,
      repository: holder.repository as ReturnType<typeof createMemoryDashboardRepository>,
    }),
}));
vi.mock("@crm/core", async (original) => ({
  ...(await original<object>()),
  listMembers: async () => backend().members,
  userNameMap: async () => new Map(backend().members.map((user) => [user.userId, user.name])),
}));
vi.mock("@crm/core/access", async (original) => ({
  ...(await original<object>()),
  getAccessSnapshot: async () => backend().snapshot(),
  listRoleNames: async () => [{ id: "r", name: "CEO" }],
}));

beforeEach(() => {
  holder.backend = createReportBackend();
  holder.repository = createMemoryDashboardRepository();
  push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const dotted = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
async function open(id: string, language: "en" | "tr" = "en") {
  cleanup();
  const page = await renderDashboard(backend().context(), id);
  if (!page) return null;
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={dotted}>{page}</FormatProvider>
    </LanguageProvider>,
  );
  await waitFor(() => expect(screen.queryByText(/^(Loading|Yükleniyor)…$/)).toBeNull());
  return userEvent.setup();
}
const stored = async () => {
  const [row] = (await listDashboards(backend().context())).filter((item) => item.createdBy);
  if (!row) throw new Error("No stored dashboard");
  return row;
};
type User = ReturnType<typeof userEvent.setup>;
/** Builds "Leads by source" through the form and returns the dialog's last state. */
async function addChart(user: User, title = "") {
  await user.click(screen.getByRole("button", { name: "Chart" }));
  await user.click(await screen.findByRole("button", { name: "Quick chart" }));
  const form = await screen.findByRole("dialog", { name: "Add Chart" });
  expect(within(form).getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
  await user.selectOptions(within(form).getByLabelText("Module"), "Leads");
  await waitFor(() =>
    expect(within(form).getByLabelText("Calculation")).toHaveProperty("disabled", false),
  );
  await user.selectOptions(within(form).getByLabelText("Grouping"), "Lead_Source");
  if (title) await user.type(within(form).getByLabelText("Component Name"), title);
  // The preview shows real numbers before anything is stored.
  await within(form).findAllByRole("img", { name: /: \d/ }, { timeout: 3000 });
  await user.click(within(form).getByRole("button", { name: "Done" }));
}
async function createDashboard(title = "") {
  const user = (await open("org-overview")) as User;
  await user.click(screen.getByRole("button", { name: "Create Dashboard" }));
  const name = screen.getByRole("textbox", { name: "Dashboard name" });
  await user.clear(name);
  await user.type(name, "Team");
  await addChart(user, title);
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(push).toHaveBeenCalled());
  return stored();
}
async function choose(user: User, button: string, item: string) {
  await user.click(screen.getByRole("button", { name: button }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

describe("dashboards", () => {
  it("shows the ready-made dashboard with numbers from records", async () => {
    await open("org-overview", "tr");
    const leads = await backend()
      .records()
      .readAll("Leads", { fields: ["Lead_Source"] });
    const sources = screen.getByRole("region", { name: "KAYNAĞA GÖRE MÜŞTERİ ADAYLARI" });
    const total = within(sources)
      .getAllByRole("link")
      .reduce((sum, link) => {
        const text = link.getAttribute("aria-label") ?? "";
        return sum + Number(text.slice(text.lastIndexOf(": ") + 2).replace(/\D/g, ""));
      }, 0);
    expect(leads.length).toBeGreaterThan(0);
    expect(total).toBe(leads.length);
    // No goal is stored anywhere, so none is shown.
    const target = screen.getByRole("region", { name: "GELİR HEDEFİ - BU YIL" });
    expect(within(target).getByText(/Hedef belirlenmedi/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Bileşen Ekle" })).toBeNull();
  });

  it("builds a chart by clicking and still has it after reopening", async () => {
    const row = await createDashboard();
    expect(push).toHaveBeenCalledWith(`/crm/org/tab/Dashboards/${row.id}`);
    await open(row.id);
    const card = screen.getByRole("region", { name: "Leads: Record Count by Lead Source" });
    const element = within(card).getAllByRole("link")[0] as HTMLElement;
    const shown = Number(element.getAttribute("aria-label")?.match(/(\d+)$/)?.[1]);
    // Clicking it opens exactly as many records.
    const address = new URL(element.getAttribute("href") ?? "", "http://test");
    const request = readRecordsRequest(Object.fromEntries(address.searchParams));
    const view = await currentView(row.id);
    if (!request) throw new Error("No request");
    const found = await listComponentRecords(backend().context(), view, request);
    expect(found?.result.rowCount).toBe(shown);
  });

  it("builds an anomaly detector, a cohort and a quadrant, and names what they show", async () => {
    const user = (await open("org-overview")) as User;
    await user.click(screen.getByRole("button", { name: "Create Dashboard" }));
    const add = async (type: string, fill: (form: HTMLElement) => Promise<void>) => {
      await user.click(screen.getByRole("button", { name: type }));
      const form = await screen.findByRole("dialog", { name: /^Add / });
      await user.selectOptions(within(form).getByLabelText("Module"), "Leads");
      await waitFor(() =>
        expect(within(form).getByLabelText("Calculation")).toHaveProperty("disabled", false),
      );
      await fill(form);
      const done = within(form).getByRole("button", { name: "Done" });
      await waitFor(() => expect(done).toHaveProperty("disabled", false));
      const preview = within(form).getByRole("region", { name: "Chart preview" });
      await within(preview).findAllByRole("img", { name: /: / }, { timeout: 3000 });
      await user.click(done);
    };
    // Nobody could say what these do, so they stay switched off instead of pretending.
    for (const kind of ["Comparator", "Zone", "Stage"])
      expect(screen.getByRole("button", { name: kind }).getAttribute("aria-disabled")).toBe("true");
    await add("Anomaly Detector", async (form) => {
      expect(within(form).queryByLabelText("Chart type")).toBeNull();
      const dates = within(within(form).getByLabelText("Date and period")).getAllByRole("option");
      expect(dates.map((option) => option.textContent)).toContain("Created Time");
      expect(dates.map((option) => option.textContent)).not.toContain("Lead Source");
    });
    await add("Cohort", async (form) => {
      await user.selectOptions(within(form).getByLabelText("Rows"), "Lead_Source");
      expect(within(form).getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
      await user.selectOptions(within(form).getByLabelText("Columns"), "Lead_Status");
    });
    await add("Quadrant", async (form) => {
      await user.selectOptions(within(form).getByLabelText("Grouping"), "Lead_Source");
      // Twice the record count is one measure, not two.
      expect(within(form).getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
      await user.selectOptions(within(form).getByLabelText("Calculation"), "sum");
      await user.selectOptions(within(form).getByLabelText("Field to calculate"), "Annual_Revenue");
    });
    const name = screen.getByRole("textbox", { name: "Dashboard name" });
    await user.clear(name);
    await user.type(name, "Three kinds");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const { id } = await stored();
    await open(id);
    expect(screen.getByText("Leads: Record Count by Created Time")).toBeTruthy();
    // Cells add up to their row, rows to the whole.
    const table = screen.getByRole("table");
    const number = (text: string | null) => Number((text || "0").replaceAll(".", ""));
    const rows = within(table).getAllByRole("row").slice(1);
    for (const row of rows) {
      const cells = within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
      const shown = (row === rows.at(-1) ? cells.slice(1) : cells).map(number);
      expect(shown.slice(0, -1).reduce((sum, value) => sum + value, 0)).toBe(shown.at(-1));
    }
    const link = within(table).getAllByRole("link")[0] as HTMLAnchorElement;
    const params = Object.fromEntries(new URL(link.href).searchParams);
    const request = readRecordsRequest(params);
    if (!request) throw new Error("No request");
    const dashboard = await findDashboard(backend().context(), id);
    const found =
      dashboard && (await listComponentRecords(backend().context(), dashboard, request));
    expect(found?.result.rowCount).toBe(number(link.textContent));
    expect(
      screen.getAllByRole("link", { name: /Sum of Annual Revenue .*, Record Count \d/ }).length,
    ).toBeGreaterThan(1);
    await open(id, "tr");
    expect(within(screen.getByRole("table")).getAllByText("Toplam")).toHaveLength(2);
  });

  it("stores moving, resizing, copying and deleting components", async () => {
    const row = await createDashboard("Sources");
    const user = (await open(row.id)) as User;
    const components = async () =>
      (await currentView(row.id)).components.map(({ title, width }) => `${title} ${width}`);
    await choose(user, "Component actions: Sources", "Wider");
    await choose(user, "Component actions: Sources", "Clone");
    await waitFor(async () =>
      expect(await components()).toEqual(["Sources 7", "Sources (copy) 7"]),
    );
    await choose(user, "Component actions: Sources (copy)", "Move earlier");
    await waitFor(async () =>
      expect(await components()).toEqual(["Sources (copy) 7", "Sources 7"]),
    );
    screen.getByRole("button", { name: "Resize Sources" }).focus();
    await user.keyboard("{ArrowLeft}");
    await waitFor(async () =>
      expect(await components()).toEqual(["Sources (copy) 7", "Sources 6"]),
    );
    await choose(user, "Component actions: Sources (copy)", "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(async () => expect(await components()).toEqual(["Sources 6"]));
  });

  it("keeps the stored version when somebody else changed the dashboard", async () => {
    const row = await createDashboard("Sources");
    const user = (await open(row.id)) as User;
    const { saveDashboard } = await import("@/lib/dashboards/actions");
    const { id, revision, components, period, ...rest } = await currentView(row.id);
    const input = {
      name: "Changed elsewhere",
      description: rest.description,
      folder: rest.folder,
      access: rest.access,
      sharedUsers: rest.sharedUsers,
      sharedRoles: rest.sharedRoles,
      period,
      components,
    };
    await saveDashboard("org", input, { id, expectedRevision: revision as number });
    await choose(user, "Component actions: Sources", "Wider");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect((await currentView(row.id)).components[0]?.width).toBe(6);
  });

  it("shares, favourites, copies, sets the default and deletes", async () => {
    const row = await createDashboard("Sources");
    const user = (await open(row.id)) as User;
    backend().signInAs("member");
    expect(await open(row.id)).toBeNull();
    backend().signInAs("admin");
    await open(row.id);
    await choose(user, "More actions", "Rename and share");
    const form = await screen.findByRole("dialog", { name: "Rename and share" });
    await user.selectOptions(
      within(form).getByRole("combobox", { name: /Who can see/ }),
      "everyone",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await stored()).access).toBe("everyone"));

    // The other person looks, but cannot change it.
    backend().signInAs("member");
    await open(row.id);
    expect(screen.getByRole("region", { name: "Sources" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Component actions/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Favorite Team" }));
    await screen.findByRole("button", { name: "Remove Team from favorites" });
    await choose(user, "More actions", "Make this my default dashboard");
    await screen.findByText("Default");
    expect(await stored()).toMatchObject({ favorite: true, isDefault: true, canEdit: false });
    push.mockReset();
    await choose(user, "More actions", "Clone");
    await waitFor(() => expect(push).toHaveBeenCalled());
    const copy = (await listDashboards(backend().context())).find(
      (item) => item.createdBy?.id === "member",
    );
    expect(copy).toMatchObject({ name: "Team (copy)", access: "private", canEdit: true });

    backend().signInAs("admin");
    await open(row.id);
    expect(screen.queryByText("Default")).toBeNull();
    await choose(user, "More actions", "Delete Dashboard");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(async () => expect(await open(row.id)).toBeNull());
  });

  it("orders folders, report sources and chart fields alphabetically in Turkish", async () => {
    const row = await createDashboard("Sources");
    const { saveDashboard } = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./dashboard-editor");
    const view = await currentView(row.id);
    for (const folder of ["İbrahim", "Ilgaz", "Çınar", "Cem"])
      await saveDashboard(
        "org",
        { ...toInput(view), name: `In ${folder}`, folder },
        { idempotencyKey: crypto.randomUUID() },
      );
    await open(row.id);
    const groups = [...document.querySelectorAll("optgroup")].map((group) => group.label);
    expect(groups).toEqual(["Cem", "Çınar", "Ilgaz", "İbrahim"]);

    const { reportBuilderActions } = await import("@/lib/definitions/bound-actions");
    const { reportSources } = await import("@/lib/dashboards/dashboards");
    for (const name of ["İbrahim report", "Ilgaz report"]) {
      const saved = await reportBuilderActions("org").save(
        {
          name,
          description: "",
          module: "Leads",
          columns: ["Last_Name"],
          criteria: null,
          grouping: [],
          aggregates: [],
          sort: null,
          folder: "",
        },
        { idempotencyKey: crypto.randomUUID() },
      );
      expect(saved.ok).toBe(true);
    }
    const sources = (await reportSources(backend().context())).map((source) => source.name);
    expect(sources.indexOf("Ilgaz report")).toBeLessThan(sources.indexOf("İbrahim report"));

    const creator = (await open("org-overview")) as User;
    await creator.click(screen.getByRole("button", { name: "Create Dashboard" }));
    await creator.click(screen.getByRole("button", { name: "Chart" }));
    await creator.click(await screen.findByRole("button", { name: "Quick chart" }));
    const form = await screen.findByRole("dialog", { name: "Add Chart" });
    await creator.selectOptions(within(form).getByLabelText("Module"), "Leads");
    await waitFor(() =>
      expect(within(form).getByLabelText("Grouping")).toHaveProperty("disabled", false),
    );
    const labels = [
      ...within(form).getByLabelText<HTMLSelectElement>("Grouping").querySelectorAll("option"),
    ]
      .filter((option) => option.value)
      .map((option) => option.textContent ?? "");
    expect(labels.length).toBeGreaterThan(2);
    expect(labels).toEqual([...labels].sort(compareText));
  });

  it("computes a shared dashboard for the person who looks", async () => {
    const row = await createDashboard("Sources");
    const { saveDashboard } = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./dashboard-editor");
    const view = await currentView(row.id);
    const input = { ...toInput(view), access: "everyone" as const };
    await saveDashboard("org", input, { id: row.id, expectedRevision: view.revision as number });
    backend().signInAs("member");
    backend().hiddenModules.add("Leads");
    Object.assign(backend().analytics, { manage: false, export: false });
    const user = (await open(row.id)) as User;
    const card = screen.getByRole("region", { name: "Sources" });
    expect(within(card).getByRole("alert").textContent).toMatch(/no access to the records/);
    expect(within(card).queryAllByRole("link")).toEqual([]);
    expect(screen.queryByRole("button", { name: "Create Dashboard" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Make this my default dashboard" });
    expect(screen.queryByRole("menuitem", { name: /Export|Clone/ })).toBeNull();

    // The server refuses what the screen does not offer.
    const actions = await import("@/lib/dashboards/actions");
    const refused = { ok: false, error: { code: "forbidden" } };
    expect(await actions.exportDashboard("org", row.id)).toEqual(refused);
    expect(await actions.previewComponents("org", view.components, null)).toEqual(refused);
    expect(await actions.deleteDashboard("org", row.id)).toEqual(refused);
    backend().analytics.view = false;
    expect(await actions.runDashboard("org", row.id)).toEqual(refused);
  });
});

async function currentView(id: string) {
  const { findDashboard } = await import("@/lib/dashboards/dashboards");
  const view = await findDashboard(backend().context(), id);
  if (!view) throw new Error("Dashboard missing");
  return view;
}
