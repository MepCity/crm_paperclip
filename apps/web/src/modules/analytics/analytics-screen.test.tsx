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
import { READY_DASHBOARDS } from "./ready-made";

// Only storage and sign-in are replaced; actions, permissions and the report engine are real.
const holder = vi.hoisted(() => ({
  backend: null as unknown,
  repository: null as unknown,
  /** Team modules the signed-in person is not in. */
  closed: [] as string[],
  addedToHome: [] as unknown[],
  /** What stood on the cards that were drawn, and the names of the files. */
  drawn: [] as string[],
  files: [] as string[],
  /** Every field is masked for what leaves the CRM. */
  masked: false,
}));
const backend = () => holder.backend as ReportBackend;
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => {
  const router = { push, refresh: vi.fn() };
  return { useRouter: () => router };
});
vi.mock("./component-picture", () => ({
  cardFile: async (card: HTMLElement) => {
    holder.drawn.push(card.textContent ?? "");
    return new Blob();
  },
}));
vi.mock("@/lib/save-blob", () => ({
  saveBlob: (_: Blob, name: string) => holder.files.push(name),
}));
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
  throughChannel: async (
    _: string,
    work: () => Promise<{ ok: true; value: { results: { id: string }[] } }>,
  ) => {
    const answer = await work();
    if (!holder.masked) return answer;
    const closed = { state: "unavailable", reason: "restricted" };
    const results = answer.value.results.map(({ id }) => ({ id, ...closed }));
    return { ok: true, value: { ...answer.value, results } };
  },
  getAccessSnapshot: async () => ({
    ...(await backend().snapshot()),
    teamModules: new Map(holder.closed.map((name) => [name, { requests: false, profile: null }])),
  }),
  listRoleNames: async () => [{ id: "r", name: "CEO" }],
  listMemberRoles: async () => backend().members.map(({ userId }) => ({ userId, roleId: "r" })),
}));

vi.mock("@/lib/home-pages", () => ({
  getHomePages: () => ({
    addToOwn: async (_: unknown, component: unknown) => holder.addedToHome.push(component),
  }),
}));

beforeEach(() => {
  holder.closed = [];
  holder.addedToHome = [];
  holder.drawn = [];
  holder.files = [];
  holder.masked = false;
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
  it("draws only what may leave the CRM, not what the screen shows", async () => {
    const user = (await open("org-overview", "tr")) as User;
    const card = () => screen.getByRole("region", { name: "MÜŞTERİ ADAYLARI BU AY" });
    const shown = card().textContent;
    expect(shown).toMatch(/\d/);
    const save = async (kind: string) => {
      await user.click(
        screen.getByRole("button", { name: "Bileşen işlemleri: MÜŞTERİ ADAYLARI BU AY" }),
      );
      await user.click(await screen.findByRole("menuitem", { name: "İndir" }));
      await user.click(await screen.findByRole("menuitem", { name: kind }));
    };
    await save("Görüntü");
    await waitFor(() => expect(holder.files).toEqual(["MÜŞTERİ ADAYLARI BU AY.png"]));
    expect(holder.drawn).toEqual([shown]);

    // A masked field stays readable on the screen and is closed on the way out.
    holder.masked = true;
    await save("PDF");
    await waitFor(() => expect(holder.files).toHaveLength(2));
    expect(holder.drawn[1]).toContain("Bu bileşen, göremediğiniz bir alanı kullanıyor.");
    expect(holder.drawn[1]).not.toMatch(/\d/);
    expect(card().textContent).toBe(shown);
  });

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
    const target = screen.getByRole("region", { name: "MÜŞTERİ ADAYI OLUŞTURMA HEDEFİ - BU YIL" });
    expect(within(target).getByText(/Hedef: 1\.000/)).toBeTruthy();
    const accounts = screen.getByRole("region", { name: "FİRMALAR BU AY" });
    expect(within(accounts).getByText(/^Geçen Ay İlgili: \d/)).toBeTruthy();
    // Whoever may only look gets no way to change it.
    backend().signInAs("member");
    Object.assign(backend().analytics, { manage: false, export: false });
    await open("org-overview", "tr");
    expect(screen.queryByRole("button", { name: "Bileşen Ekle" })).toBeNull();
  });

  it.each(READY_DASHBOARDS.map(({ id }) => id))(
    "computes and stores every component of %s",
    async (id) => {
      const view = await currentView(id);
      const { runDashboard, saveDashboard } = await import("@/lib/dashboards/actions");
      const run = await runDashboard("org", id, undefined);
      if (!run.ok) throw new Error(run.error.code);
      expect(run.value.results).toHaveLength(view.components.length);
      // Only what needs a mailbox has no number.
      const missing = run.value.results.filter((result) => result.state === "unavailable");
      expect(missing.map(({ id }) => id)).toEqual(
        view.components.filter(({ pending }) => pending).map((item) => item.id),
      );
      // Every component passes the checks of one made by hand.
      const { toInput } = await import("./stored");
      const input = toInput(view);
      const components = view.components.map((item) => ({ ...item, id: `${item.id}-copy` }));
      const saved = await saveDashboard(
        "org",
        { ...input, components },
        { id, expectedRevision: 0 },
      );
      expect(saved.ok).toBe(true);
    },
  );

  it("lists the ready-made dashboards in one order, in the language of whoever looks", async () => {
    await open("sales-trend", "tr");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Genel bakış seçici: Satış Eğilimi" }));
    const chooser = within(await screen.findByRole("dialog", { name: "Genel bakış seçici" }));
    const offered = () =>
      within(chooser.getByRole("list"))
        .getAllByRole("listitem")
        .map((item) => within(item).getAllByRole("button")[0]?.textContent);
    expect(offered()).toEqual([
      "Kuruluşa Genel Bakış",
      "Müşteri Adayı Analitikleri",
      "Satış Fırsatı İçgörüleri",
      "Pazarlama Ölçümleri",
      "Aktivite İstatistikleri",
      "Satış Eğilimi",
      "Satış İzleme Eğilimi",
    ]);
    await user.type(chooser.getByRole("textbox", { name: "Ara" }), "eğilim");
    expect(offered()).toEqual(["Satış Eğilimi", "Satış İzleme Eğilimi"]);
    await user.click(chooser.getByRole("button", { name: "Satış İzleme Eğilimi" }));
    expect(push).toHaveBeenCalledWith("/crm/org/tab/Dashboards/sales-followup-trend");
    expect(screen.getByRole("region", { name: "Kişiler Oluşturuldu" })).toBeTruthy();
  });

  it("offers ready components by section", async () => {
    const user = (await open("org-overview", "tr")) as User;
    await user.click(screen.getByRole("button", { name: "Bileşen Ekle" }));
    await user.click(await screen.findByRole("button", { name: "Galeriden seç" }));
    const gallery = within(await screen.findByRole("dialog", { name: "Analytics Galerisi" }));
    expect(gallery.queryByRole("button", { name: /AÇIK GÖREVLER/ })).toBeNull();
    await user.click(gallery.getByRole("button", { name: "Aktivite İstatistikleri" }));
    await user.click(gallery.getByRole("button", { name: /AÇIK GÖREVLER/ }));
    await waitFor(async () =>
      expect((await currentView("org-overview")).components.at(-1)?.title).toBe("openTasks"),
    );
  });

  it("changes the ready-made dashboard for everybody", async () => {
    const user = (await open("org-overview", "tr")) as User;
    await user.click(screen.getByRole("button", { name: "Bileşen Ekle" }));
    await user.click(await screen.findByRole("button", { name: "Galeriden seç" }));
    const gallery = within(await screen.findByRole("dialog", { name: "Analytics Galerisi" }));
    await user.click(gallery.getByRole("button", { name: /SEKTÖR BAZINDA FİRMALAR/ }));
    await waitFor(async () =>
      expect((await currentView("org-overview")).components).toHaveLength(10),
    );
    await choose(user, "Bileşen işlemleri: FİRMALAR BU AY", "Düzenle");
    const form = within(await screen.findByRole("dialog", { name: "Bileşeni düzenle" }));
    expect(form.getByLabelText("Bileşen Adı")).toHaveProperty("value", "FİRMALAR BU AY");
    await waitFor(() =>
      expect(form.getByRole("button", { name: "Bitti" })).toHaveProperty("disabled", false),
    );
    await user.click(form.getByRole("button", { name: "Bitti" }));
    await choose(user, "Bileşen işlemleri: BU AYKİ GELİR", "Sil");
    await user.click(await screen.findByRole("button", { name: "Sil" }));
    await waitFor(async () =>
      expect((await currentView("org-overview")).components).toHaveLength(9),
    );

    // The names still follow the language of whoever looks.
    backend().signInAs("member");
    await open("org-overview");
    expect(screen.getByRole("region", { name: "ACCOUNTS BY INDUSTRY" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "ACCOUNTS THIS MONTH" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "REVENUE THIS MONTH" })).toBeNull();
    expect((await listDashboards(backend().context()))[0]).toMatchObject({
      id: "org-overview",
      createdBy: null,
      access: "everyone",
    });
  });

  it("offers no access settings for any ready-made dashboard: everybody has them", async () => {
    for (const { id, input } of READY_DASHBOARDS) {
      const user = (await open(id)) as User;
      await user.click(screen.getByRole("button", { name: "Edit dashboard" }));
      expect(screen.getByRole("textbox", { name: "Dashboard name" })).toHaveProperty(
        "value",
        input.name,
      );
      expect(screen.queryByRole("button", { name: "Edit dashboard access" })).toBeNull();
    }
  });

  it("keeps the components an editor cannot see, and offers no period or default", async () => {
    backend().signInAs("member");
    const { saveDashboard } = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./stored");
    const user = (await open("org-overview")) as User;
    expect(screen.queryByRole("combobox", { name: "Period" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More actions" }));
    const names = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(names).toEqual([
      "Add Dashboard Filters",
      "Clone",
      "Reorder",
      "View Full Screen",
      "Delete",
    ]);
    holder.closed = ["Accounts"];
    const view = await currentView("org-overview");
    expect(view.components).toHaveLength(8);
    const saved = await saveDashboard(
      "org",
      { ...toInput(view), components: view.components.slice(1) },
      { id: view.id, expectedRevision: 0 },
    );
    expect(saved.ok && saved.value.components.length).toBe(7);
    holder.closed = [];
    expect((await currentView("org-overview")).components.map(({ id }) => id)).toContain(
      "accountsThisMonth",
    );
  });

  it("prints, downloads and sends one component to the home page", async () => {
    const row = await createDashboard("Sources");
    const user = (await open(row.id)) as User;
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await choose(user, "Component actions: Sources", "Print");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    await choose(user, "Component actions: Sources", "Add to Home");
    await screen.findByText('"Sources" is now on your home page.');
    const [component] = (await currentView(row.id)).components;
    expect(holder.addedToHome).toMatchObject([
      { kind: "dashboard", dashboardId: row.id, componentId: component?.id },
    ]);
    const { exportDashboard } = await import("@/lib/dashboards/actions");
    const run = await exportDashboard("org", "org-overview", undefined, "leadsThisMonth");
    expect(run.ok && run.value.results.map(({ id }) => id)).toEqual(["leadsThisMonth"]);
  });

  it("moves a component to another dashboard and lets the ready-made one go", async () => {
    const row = await createDashboard("Sources");
    const user = (await open(row.id)) as User;
    await choose(user, "Component actions: Sources", "Move to another dashboard");
    const dialog = within(await screen.findByRole("dialog", { name: "Move to another dashboard" }));
    await user.selectOptions(dialog.getByLabelText("Dashboard"), "org-overview");
    await user.click(dialog.getByRole("button", { name: "Move" }));
    await waitFor(async () => expect((await currentView(row.id)).components).toEqual([]));
    expect((await currentView("org-overview")).components.at(-1)?.title).toBe("Sources");

    await open("org-overview");
    await choose(user, "More actions", "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(async () => expect(await open("org-overview")).toBeNull());
    const left = (await listDashboards(backend().context())).map(({ id }) => id);
    expect(left).toContain(row.id);
    expect(left).not.toContain("org-overview");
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
    const add = async (
      type: string,
      style: string | null,
      fill: (form: HTMLElement) => Promise<void>,
    ) => {
      await user.click(screen.getByRole("button", { name: type }));
      if (style) await user.click(await screen.findByRole("button", { name: style }));
      const form = await screen.findByRole("dialog", { name: /^Add / });
      await user.selectOptions(within(form).getByLabelText("Module"), "Leads");
      await waitFor(() =>
        expect(within(form).getAllByLabelText(/Calculation/)[0]).toHaveProperty("disabled", false),
      );
      await fill(form);
      const done = within(form).getByRole("button", { name: "Done" });
      await waitFor(() => expect(done).toHaveProperty("disabled", false));
      const preview = within(form).getByRole("region", { name: "Chart preview" });
      await within(preview).findAllByRole("img", { name: /: / }, { timeout: 3000 });
      await user.click(done);
    };
    await add("Anomaly Detector", null, async (form) => {
      expect(within(form).queryByLabelText("Chart type")).toBeNull();
      const dates = within(within(form).getByLabelText("Date field")).getAllByRole("option");
      expect(dates.map((option) => option.textContent)).toContain("Created Time");
      expect(dates.map((option) => option.textContent)).not.toContain("Lead Source");
      // The duration has no default, and a year has too many days.
      expect(within(form).getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
      await user.selectOptions(within(form).getByLabelText("Anomaly duration"), "this_year");
      const daily = within(form).getByRole("option", { name: "Daily" });
      expect(daily).toHaveProperty("disabled", true);
    });
    await add("Cohort", "Standard, by group", async (form) => {
      await user.selectOptions(within(form).getByLabelText("Cohort analysis for"), "Lead_Source");
      expect(within(form).getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
      await user.selectOptions(within(form).getByLabelText("Duration until"), "Modified_Time");
      await user.selectOptions(within(form).getByLabelText("Duration interval"), "year");
    });
    await add("Quadrant", "Standard, points", async (form) => {
      await user.selectOptions(within(form).getByLabelText("Grouping"), "Lead_Source");
      // Twice the record count is one measure, not two.
      expect(within(form).getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
      await user.selectOptions(within(form).getByLabelText("Y axis: Calculation"), "sum");
      await user.selectOptions(
        within(form).getByLabelText("Y axis: Field to calculate"),
        "Annual_Revenue",
      );
    });
    const name = screen.getByRole("textbox", { name: "Dashboard name" });
    await user.clear(name);
    await user.type(name, "Three kinds");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const { id } = await stored();
    await open(id);
    expect(screen.getByText("Leads: Record Count by Created Time")).toBeTruthy();
    // Cells add up to their row, but for the records the note names.
    const outside = Number(
      screen
        .getByText(/outside the shown durations: \d/)
        .textContent?.match(/durations: (\d+)/)?.[1],
    );
    let missing = 0;
    const table = screen.getByRole("table");
    const number = (text: string | null) => Number((text || "0").replaceAll(".", ""));
    const rows = within(table).getAllByRole("row").slice(1);
    for (const row of rows) {
      const cells = within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
      const shown = (row === rows.at(-1) ? cells.slice(1) : cells).map(number);
      const sum = shown.slice(0, -1).reduce((total, value) => total + value, 0);
      if (row !== rows.at(-1)) missing += (shown.at(-1) ?? 0) - sum;
      else expect((shown.at(-1) ?? 0) - sum).toBe(outside);
    }
    expect(missing).toBe(outside);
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

  it("builds a zone, a comparator and a stage component by clicking", async () => {
    const user = (await open("org-overview")) as User;
    await user.click(screen.getByRole("button", { name: "Create Dashboard" }));
    const start = async (type: string, style: string) => {
      await user.click(screen.getByRole("button", { name: type }));
      await user.click(await screen.findByRole("button", { name: style }));
      return within(await screen.findByRole("dialog", { name: /^Add / }));
    };
    type Form = Awaited<ReturnType<typeof start>>;
    const finish = async (form: Form) => {
      const done = form.getByRole("button", { name: "Done" });
      await waitFor(() => expect(done).toHaveProperty("disabled", false));
      const preview = within(form.getByRole("region", { name: "Chart preview" }));
      await preview.findAllByRole("img", { name: /: / }, { timeout: 3000 });
      await user.click(done);
    };
    const ready = (element: () => HTMLElement) =>
      waitFor(() => expect(element()).toHaveProperty("disabled", false));

    const zone = await start("Zone", "Advanced, bubbles");
    await user.selectOptions(zone.getByLabelText("Module"), "Leads");
    await ready(() => zone.getByLabelText("X axis: Calculation"));
    await user.selectOptions(zone.getByLabelText("X axis: Calculation"), "sum");
    await user.selectOptions(zone.getByLabelText("X axis: Field to calculate"), "Annual_Revenue");
    await user.selectOptions(zone.getByLabelText("Grouping"), "Lead_Source");
    await user.click(zone.getByLabelText("Display as shortened numbers"));
    expect(zone.getByText("Example: 1,6 K")).toBeTruthy();
    await user.type(zone.getByLabelText("Component Name"), "Zones");
    await finish(zone);

    const comparator = await start("Comparator", "Elegant");
    const add = () => comparator.getByRole("button", { name: /Add your first parameter/ });
    expect(add()).toHaveProperty("disabled", true);
    await user.click(comparator.getByRole("button", { name: /Choose what to compare/ }));
    // The person who builds it can compare themselves too.
    await user.click(await screen.findByRole("option", { name: /Ada Admin/ }));
    await user.click(screen.getByRole("option", { name: /Mia Member/ }));
    await user.keyboard("{Escape}");
    await ready(add);
    await user.click(add());
    expect(comparator.getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
    await user.type(comparator.getByLabelText("Parameter name"), "All leads");
    await user.selectOptions(comparator.getByLabelText("Module"), "Leads");
    await ready(() => comparator.getByRole("button", { name: "Save parameter" }));
    await user.click(comparator.getByRole("button", { name: "Save parameter" }));
    await user.type(comparator.getByLabelText("Component Name"), "People");
    await finish(comparator);

    const stage = await start("Stage", "Tabular");
    await user.selectOptions(stage.getByLabelText("Module"), "Deals");
    await ready(() => stage.getByLabelText("Define count of"));
    await user.selectOptions(stage.getByLabelText("Define count of"), "Stage");
    // The picklist of deals says itself what wins and loses.
    expect(stage.getByText(/All closed won stages: Closed Won/)).toBeTruthy();
    await user.type(stage.getByLabelText("Component Name"), "Stages");
    await finish(stage);

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const { id } = await stored();
    expect((await currentView(id)).components.map(({ type, style }) => [type, style])).toEqual([
      ["zone", "advanced"],
      ["comparator", "elegant"],
      ["stage", "table"],
    ]);
    await open(id, "tr");
    const people = within(screen.getByRole("region", { name: "People" }));
    expect(people.getByRole("columnheader", { name: "Ada Admin" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Bölge [1-4]\/4$/ }).length).toBeGreaterThan(1);
    const stages = within(screen.getByRole("region", { name: "Stages" }));
    expect(stages.getByRole("columnheader", { name: "Durduruldu" })).toBeTruthy();
    expect(stages.getByText(/Genel kazanma oranı/)).toBeTruthy();
  });

  it("filters one component for the person who looks, within the chosen fields", async () => {
    const row = await createDashboard("Sources");
    const actions = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./stored");
    const view = await currentView(row.id);
    const [component] = view.components;
    if (!component) throw new Error("No component");
    const input = {
      ...toInput(view),
      access: "everyone" as const,
      components: [{ ...component, filter: { fields: ["Lead_Source"], criteria: null } }],
    };
    const saved = await actions.saveDashboard("org", input, {
      id: row.id,
      expectedRevision: view.revision as number,
    });
    expect(saved.ok).toBe(true);
    backend().signInAs("member");
    const user = (await open(row.id)) as User;
    const card = () => within(screen.getByRole("region", { name: "Sources" }));
    await user.click(card().getByRole("button", { name: "Filter Sources" }));
    const dialog = within(await screen.findByRole("dialog", { name: /Component filter/ }));
    // Only editors keep a filter for everybody.
    expect(dialog.queryByRole("button", { name: /save for everyone/ })).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    backend().signInAs("admin");
    const partner = { field: "Lead_Source", comparator: "equal", value: "Partner" } as const;
    const run = (criteria: object) =>
      actions.runDashboard("org", row.id, undefined, component.id, {
        [component.id]: { criteria },
      } as never);
    const narrowed = await run(partner);
    if (!narrowed.ok) throw new Error("Not computed");
    expect(narrowed.value.results).toMatchObject([
      { state: "ready", points: [{ key: "Partner" }] },
    ]);
    // Nobody can ask for a field the author did not offer.
    expect(await run({ ...partner, field: "Company" })).toEqual({
      ok: false,
      error: { code: "validation" },
    });
    backend().signInAs("member");
    // The offered fields are only those this person may see.
    const offer = await actions.dashboardFilterFields("org", row.id, component.id);
    expect(offer.ok && offer.value.fields.map((field) => field.apiName)).toEqual(["Lead_Source"]);
    backend().hiddenFields.add("Leads.Lead_Source");
    const hidden = await actions.dashboardFilterFields("org", row.id, component.id);
    expect(hidden.ok && hidden.value.fields).toEqual([]);
  });

  it("stores moving, resizing, copying and deleting components", async () => {
    const row = await createDashboard("Sources");
    const user = (await open(row.id)) as User;
    const components = async () =>
      (await currentView(row.id)).components.map(({ title, width }) => `${title} ${width}`);
    screen.getByRole("button", { name: "Resize Sources" }).focus();
    await user.keyboard("{ArrowRight}");
    await choose(user, "Component actions: Sources", "Clone");
    await waitFor(async () =>
      expect(await components()).toEqual(["Sources 7", "Sources (copy) 7"]),
    );
    await choose(user, "More actions", "Reorder");
    const order = within(await screen.findByRole("dialog", { name: "Reorder" }));
    await user.click(order.getByRole("button", { name: "Move Sources (copy) up" }));
    await user.click(order.getByRole("button", { name: "Save order" }));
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
    screen.getByRole("button", { name: "Resize Sources" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect((await currentView(row.id)).components[0]?.width).toBe(6);
  });

  it("shares, favourites, copies and deletes", async () => {
    const row = await createDashboard("Sources");
    const user = (await open(row.id)) as User;
    backend().signInAs("member");
    expect(await open(row.id)).toBeNull();
    backend().signInAs("admin");
    await open(row.id);
    await user.click(screen.getByRole("button", { name: "Edit dashboard" }));
    await user.click(await screen.findByRole("button", { name: "Edit dashboard access" }));
    const form = await screen.findByRole("dialog", { name: "Rename and share" });
    await user.selectOptions(
      within(form).getByRole("combobox", { name: /Who can see/ }),
      "everyone",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => expect((await stored()).access).toBe("everyone"));

    // The other person looks, but cannot change it.
    backend().signInAs("member");
    await open(row.id);
    expect(screen.getByRole("region", { name: "Sources" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Component actions: Sources" }));
    await screen.findByRole("menuitem", { name: "Add to Home" });
    expect(screen.queryByRole("menuitem", { name: /Edit|Clone|Delete|Move/ })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Favorite Team" }));
    await screen.findByRole("button", { name: "Remove Team from favorites" });
    expect(await stored()).toMatchObject({ favorite: true, canEdit: false });
    push.mockReset();
    await choose(user, "More actions", "Clone");
    await waitFor(() => expect(push).toHaveBeenCalled());
    const copy = (await listDashboards(backend().context())).find(
      (item) => item.createdBy?.id === "member",
    );
    expect(copy).toMatchObject({ name: "Team (copy)", access: "private", canEdit: true });

    backend().signInAs("admin");
    await open(row.id);
    await choose(user, "More actions", "Delete");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(async () => expect(await open(row.id)).toBeNull());
  });

  it("orders folders, report sources and chart fields alphabetically in Turkish", async () => {
    const row = await createDashboard("Sources");
    const { saveDashboard } = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./stored");
    const view = await currentView(row.id);
    for (const folder of ["İbrahim", "Ilgaz", "Çınar", "Cem"])
      await saveDashboard(
        "org",
        { ...toInput(view), name: `In ${folder}`, folder },
        { idempotencyKey: crypto.randomUUID() },
      );
    await open(row.id);
    const chooser = userEvent.setup();
    await chooser.click(screen.getByRole("button", { name: /^Overview selector/ }));
    const groups = within(await screen.findByRole("dialog", { name: "Overview selector" }))
      .getAllByRole("list")
      .map((list) => list.getAttribute("aria-label"));
    expect(groups).toEqual(["Manage Dashboards", "Cem", "Çınar", "Ilgaz", "İbrahim"]);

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

  it("narrows the whole dashboard, says where it cannot, and remembers it for one person", async () => {
    const row = await createDashboard("Sources");
    const { saveDashboard, runDashboard } = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./stored");
    const view = await currentView(row.id);
    const [chart] = view.components;
    if (!chart) throw new Error("No component");
    const kpi = { ...chart, id: "deals", type: "kpi" as const, title: "Deals", module: "Deals" };
    await saveDashboard(
      "org",
      {
        ...toInput(view),
        access: "everyone",
        components: [chart, { ...kpi, grouping: null, limit: null }],
      },
      { id: row.id, expectedRevision: view.revision as number },
    );
    const shown = (name: string) =>
      within(screen.getByRole("region", { name }))
        .getAllByRole("link")
        .map((link) => link.getAttribute("aria-label"));
    // Everyone sees their own leads here.
    backend().signInAs("member");
    for (const Lead_Source of ["Partner", "Cold Call"])
      await backend().records().create("Leads", { Last_Name: "Own", Company: "Own", Lead_Source });
    await open(row.id);
    const ofMember = shown("Sources");
    expect(ofMember).toHaveLength(2);
    backend().signInAs("admin");
    const user = (await open(row.id)) as User;
    const all = shown("Sources");
    const deals = shown("Deals");
    expect(all.length).toBeGreaterThan(1);

    await choose(user, "More actions", "Add Dashboard Filters");
    const form = within(await screen.findByRole("dialog", { name: "Dashboard Filters" }));
    expect(form.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    await user.selectOptions(form.getByLabelText("Module"), "Leads");
    await waitFor(() =>
      expect(form.getByRole("button", { name: "Fields" })).toHaveProperty("disabled", false),
    );
    await user.click(form.getByRole("button", { name: "Fields" }));
    expect(screen.queryByRole("option", { name: "Company" })).toBeNull();
    await user.click(await screen.findByRole("option", { name: "Lead Source" }));
    await user.keyboard("{Escape}");
    await user.click(form.getByRole("button", { name: "Save" }));

    const bar = () => within(screen.getByRole("region", { name: "Dashboard Filters" }));
    await user.selectOptions(await bar().findByLabelText("Field 1"), "Lead_Source");
    const value = bar().getByLabelText<HTMLSelectElement>("Value 1");
    const label = all[0]?.split(":")[0] ?? "";
    await user.selectOptions(value, label);
    const criteria = { field: "Lead_Source", comparator: "equal" as const, value: value.value };
    await user.click(bar().getByRole("button", { name: "Save for me" }));
    await waitFor(() => expect(shown("Sources")).toHaveLength(1));
    expect(shown("Sources")[0]).toContain(label);
    // Deals have no lead source: their number stays, and says so.
    expect(shown("Deals")).toEqual(deals);
    const mark = "Deals: the dashboard filter does not apply to this component";
    expect(screen.getByRole("img", { name: mark })).toBeTruthy();
    await screen.findByText(/Saved for you/);

    // The author finds the chosen field when changing the filter.
    await choose(user, "More actions", "Edit Dashboard Filters");
    const edit = within(await screen.findByRole("dialog", { name: "Dashboard Filters" }));
    await waitFor(() =>
      expect(edit.getByRole("button", { name: "Fields" }).textContent).toContain("Lead Source"),
    );
    expect(edit.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false);
    await user.click(edit.getByRole("button", { name: "Cancel" }));

    // The records behind the number are narrowed alike.
    const href = screen
      .getByRole("region", { name: "Sources" })
      .querySelector("a")
      ?.getAttribute("href");
    const request = readRecordsRequest(
      Object.fromEntries(new URL(href ?? "", "http://test").searchParams),
    );
    expect(request?.wide).toEqual(criteria);
    const dashboard = await currentView(row.id);
    const listed = await listComponentRecords(backend().context(), dashboard, {
      component: chart.id,
      ...(request?.wide ? { wide: request.wide } : {}),
    });
    expect(listed?.result.rowCount).toBe(Number(all[0]?.match(/\d+/)?.[0]));

    // It is there again for this person and nobody else, who may use the filter too.
    await open(row.id);
    expect(shown("Sources")).toHaveLength(1);
    backend().signInAs("member");
    await open(row.id);
    expect(shown("Sources")).toEqual(ofMember);
    expect(screen.queryByRole("button", { name: "Dashboard Filters, applied" })).toBeNull();
    expect(await runDashboard("org", row.id, null, undefined, {}, criteria)).toMatchObject({
      ok: true,
      value: { unfiltered: ["deals"] },
    });
    // Neither another field nor one this person may not see can be asked.
    const failed = { ok: false, error: { code: "validation" } };
    const company = { field: "Company", comparator: "equal" as const, value: "x" };
    expect(await runDashboard("org", row.id, null, undefined, {}, company)).toEqual(failed);
    backend().hiddenFields.add("Leads.Lead_Source");
    expect(await runDashboard("org", row.id, null, undefined, {}, criteria)).toEqual(failed);
    backend().hiddenFields.clear();

    backend().signInAs("admin");
    const again = (await open(row.id)) as User;
    await again.click(bar().getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(shown("Sources")).toEqual(all));
    await open(row.id);
    expect(shown("Sources")).toEqual(all);
  });

  it("puts components in order and shows the dashboard alone on the screen", async () => {
    const row = await createDashboard("Sources");
    const { saveDashboard } = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./stored");
    const view = await currentView(row.id);
    const [first] = view.components;
    if (!first) throw new Error("No component");
    await saveDashboard(
      "org",
      { ...toInput(view), components: [first, { ...first, id: "two", title: "Second" }] },
      { id: row.id, expectedRevision: view.revision as number },
    );
    const user = (await open(row.id)) as User;
    await choose(user, "More actions", "Reorder");
    const dialog = within(await screen.findByRole("dialog", { name: "Reorder" }));
    expect(dialog.getByRole("button", { name: "Move Second down" })).toHaveProperty(
      "disabled",
      true,
    );
    await user.click(dialog.getByRole("button", { name: "Move Second up" }));
    await user.click(dialog.getByRole("button", { name: "Save order" }));
    await waitFor(async () =>
      expect((await currentView(row.id)).components.map(({ title }) => title)).toEqual([
        "Second",
        "Sources",
      ]),
    );

    const page = screen.getByRole("region", { name: "Analytics" });
    await choose(user, "More actions", "View Full Screen");
    expect(page.className).toContain("fixed");
    await user.click(screen.getByRole("button", { name: "Leave full screen" }));
    expect(page.className).not.toContain("fixed");
    await choose(user, "More actions", "View Full Screen");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await user.keyboard("{Escape}");
    expect(page.className).not.toContain("fixed");
  });

  it("computes a shared dashboard for the person who looks", async () => {
    const row = await createDashboard("Sources");
    const { saveDashboard } = await import("@/lib/dashboards/actions");
    const { toInput } = await import("./stored");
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
    await screen.findByRole("menuitem", { name: "View Full Screen" });
    expect(screen.queryByRole("menuitem", { name: /Clone|Delete/ })).toBeNull();

    // The server refuses what the screen does not offer.
    const actions = await import("@/lib/dashboards/actions");
    const refused = { ok: false, error: { code: "forbidden" } };
    expect(await actions.exportDashboard("org", row.id)).toEqual(refused);
    expect(await actions.previewComponents("org", view.components, null)).toEqual(refused);
    expect(await actions.deleteDashboard("org", row.id)).toEqual(refused);
    backend().analytics.view = false;
    expect(await actions.runDashboard("org", row.id)).toEqual(refused);
  });

  it("styles dashboard card titles, left-aligned KPI with inline change, tray empty state and hover controls", async () => {
    await open("org-overview", "tr");
    const card = screen.getByRole("region", { name: "MÜŞTERİ ADAYLARI BU AY" });
    expect(card.className).toContain("group/card");
    expect(card.className).toContain("rounded-md");
    expect(card.className).not.toContain("border-border");
    expect(card.parentElement?.style.gap).toBe("var(--size-card-grid-gap)");

    // Heading row: 74px group select, board select with star inside, grey scope pill, 32px right controls.
    const groupSelect = screen.getByRole("combobox", { name: "Pano listesi" });
    expect(groupSelect.className).toContain("h-(--size-analytics-control-height)");
    expect(groupSelect.className).toContain("rounded-(--radius-analytics-control)");
    expect(groupSelect.parentElement?.className).toContain(
      "w-(--size-analytics-group-select-width)",
    );

    const favoriteBtn = screen.getByRole("button", {
      name: "Kuruluşa Genel Bakış favorilere ekle",
    });
    const boardBtn = screen.getByRole("button", {
      name: "Genel bakış seçici: Kuruluşa Genel Bakış",
    });
    expect(favoriteBtn.parentElement).toBe(boardBtn.parentElement);
    expect(favoriteBtn.parentElement?.className).toContain("h-(--size-analytics-control-height)");
    expect(favoriteBtn.parentElement?.className).toContain("rounded-(--radius-analytics-control)");

    const scopePill = screen.getByRole("status", { name: "Kapsam: Tüm Kullanıcılar" });
    expect(scopePill.className).toContain("bg-(--color-analytics-scope-pill)");
    expect(scopePill.querySelector("svg")).toBeTruthy();

    for (const name of [
      "Tüm bileşenleri yenile",
      "Bileşen Ekle",
      "Pano Oluştur",
      "Diğer işlemler",
    ]) {
      const control = screen.getByRole("button", { name });
      expect(control.className).toContain("h-(--size-analytics-control-height)");
    }
    expect(screen.getByRole("button", { name: "Diğer işlemler" }).className).toContain(
      "bg-surface",
    );

    // KPI card: 20px semibold value, 14px change, 13px bottom-left previous line.
    const kpiLink = within(card).getByRole("link", { name: /^MÜŞTERİ ADAYLARI BU AY:/ });
    expect(kpiLink.className).toContain("text-[length:var(--size-kpi-value-font)]");
    expect(kpiLink.className).toContain("font-semibold");
    const relativeLink = within(card)
      .getByText(/^Geçen Ay İlgili:/)
      .closest("a, span[role=img]");
    expect(relativeLink?.className).toContain("text-[length:var(--size-kpi-relative-font)]");

    // Target meter: thick light-grey track, orange reached arc when below target, dark needle, ends and remaining.
    const meter = screen.getByRole("region", { name: "MÜŞTERİ ADAYI OLUŞTURMA HEDEFİ - BU YIL" });
    const track = meter.querySelector('[data-meter-part="track"]');
    expect(track?.getAttribute("stroke")).toBe("var(--color-target-meter-track)");
    expect(track?.getAttribute("stroke-width")).toBe("34");
    const reached = meter.querySelector('[data-meter-part="reached"]');
    expect(reached?.getAttribute("stroke")).toBe("var(--color-target-meter-below)");
    expect(meter.querySelector('[data-meter-part="needle"]')?.getAttribute("fill")).toBe(
      "var(--color-target-meter-needle)",
    );
    expect(within(meter).getByText("0")).toBeTruthy();
    expect(within(meter).getByText("Hedef: 1.000")).toBeTruthy();
    expect(within(meter).getByText(/^Kalan : /)).toBeTruthy();

    // Target bar: 60px light-green bar, dark target line with Hedef beside it, right square legend.
    const barCard = screen.getByRole("region", { name: "GELİR HEDEFİ - BU YIL" });
    const barEl = within(barCard).getByRole("link", { name: /^GELİR HEDEFİ - BU YIL:/ });
    expect(barEl.className).toContain("h-(--size-target-bar-height)");
    expect(barEl.style.backgroundColor).toBe("var(--color-target-bar-fill)");
    expect(barCard.querySelector("[data-target-line]")).toBeTruthy();
    expect(within(barCard).getByText(/^Hedef: /)).toBeTruthy();
    const swatch = barCard.querySelector("[data-legend-swatch]");
    expect(swatch?.className).not.toContain("rounded-full");
    expect(swatch?.parentElement?.className).toContain("justify-end");

    const heading = within(card).getByRole("heading", { level: 2 });
    expect(heading.className).toContain("text-[length:var(--size-card-title-font)]");
    expect(heading.className).toContain("font-semibold");
    expect(heading.className).toContain("text-text");
    expect(heading.className).not.toContain("tracking-wider");
    expect(heading.className).not.toContain("text-text-muted");

    const refresh = within(card).getByRole("button", { name: "Bileşeni Yenile" });
    expect(refresh.className).toContain("opacity-0");
    expect(refresh.className).toContain("group-hover/card:opacity-100");
    expect(refresh.className).toContain("group-focus-within/card:opacity-100");

    const actions = within(card).getByRole("button", {
      name: "Bileşen işlemleri: MÜŞTERİ ADAYLARI BU AY",
    });
    expect(actions.className).toContain("opacity-0");
    expect(actions.className).toContain("group-hover/card:opacity-100");
    expect(actions.className).toContain("group-focus-within/card:opacity-100");

    // In edit mode, the resize corner also reveals only on hover/focus.
    const editor = (await open("org-overview")) as User;
    await editor.click(screen.getByRole("button", { name: "Create Dashboard" }));
    await addChart(editor, "Editable");
    const resize = await screen.findByRole("button", { name: "Resize Editable" });
    expect(resize.className).toContain("opacity-0");
    expect(resize.className).toContain("group-hover/card:opacity-100");
    expect(resize.className).toContain("group-focus-within/card:opacity-100");
  });
});

async function currentView(id: string) {
  const { findDashboard } = await import("@/lib/dashboards/dashboards");
  const view = await findDashboard(backend().context(), id);
  if (!view) throw new Error("Dashboard missing");
  return view;
}
