import { createDashboardPort } from "@crm/core/dashboards";
import { createMemoryDashboardRepository } from "@crm/core/dashboards/memory";
import { DOTTED_DAY_FIRST_FORMAT, formatOptionsFromOrganization } from "@crm/core/format";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeletedPage from "@/app/crm/[orgSlug]/tab/Dashboards/deleted/page";
import ManagePage from "@/app/crm/[orgSlug]/tab/Dashboards/manage/page";
import { LanguageProvider } from "@/i18n/client-provider";
import { favoriteComponent, saveDashboard } from "@/lib/dashboards/actions";
import { renderDashboard } from "@/lib/dashboards/dashboard-page";
import { dashboardTrash, findDashboard, listDashboards } from "@/lib/dashboards/dashboards";
import { FormatProvider } from "@/lib/format-context";
import { createReportBackend, type ReportBackend } from "@/modules/reports/test-backend";
import { toInput } from "./stored";

// Only storage and sign-in are replaced; actions, permissions and the report engine are real.
const holder = vi.hoisted(() => ({
  backend: null as unknown,
  repository: null as unknown,
  /** Team modules the signed-in person is not in. */
  closed: [] as string[],
}));
const backend = () => holder.backend as ReportBackend;
const refresh = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => {
  const router = { push, refresh };
  return { useRouter: () => router };
});
vi.mock("@/i18n/request", async () => {
  const { translator } = await import("@/i18n/catalogs");
  return { getUiTranslations: async () => translator("tr") };
});
vi.mock("@/lib/page-language", () => ({ titleMetadata: () => undefined }));
vi.mock("@/components/shell/page-title", () => ({ PageTitle: () => null }));
vi.mock("@/components/shell/access-denied", () => ({ AccessDenied: () => <p>denied</p> }));
vi.mock("@/lib/access/settings-gate", () => ({ canViewFeature: async () => true }));
vi.mock("@/lib/session", () => ({ requireOrgContext: async () => backend().context() }));
vi.mock("@/lib/records", () => ({ getRecordService: () => backend().records() }));
vi.mock("@/lib/home-pages", () => ({ getHomePages: () => ({}) }));
vi.mock("@/lib/format-settings", () => ({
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
  getAccessSnapshot: async () => ({
    ...(await backend().snapshot()),
    teamModules: new Map(holder.closed.map((name) => [name, { requests: false, profile: null }])),
  }),
  listRoleNames: async () => [{ id: "r", name: "CEO" }],
}));

beforeEach(() => {
  holder.closed = [];
  holder.backend = createReportBackend();
  holder.repository = createMemoryDashboardRepository();
  push.mockReset();
});
afterEach(cleanup);

const dotted = formatOptionsFromOrganization(DOTTED_DAY_FIRST_FORMAT);
const show = (page: ReactNode) => {
  cleanup();
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={dotted}>{page}</FormatProvider>
    </LanguageProvider>,
  );
  return userEvent.setup();
};
const params = Promise.resolve({ orgSlug: "org" });
const manage = async () => show(await ManagePage({ params }));
const trash = async () => show(await DeletedPage({ params }));
const list = () => listDashboards(backend().context());
async function make(name: string) {
  const view = await findDashboard(backend().context(), "lead-analytics");
  if (!view) throw new Error("No dashboard");
  const made = await saveDashboard(
    "org",
    { ...toInput(view), name, description: "Weekly", access: "private" },
    { idempotencyKey: name },
  );
  if (!made.ok) throw new Error(made.error.code);
  return made.value;
}
const rowOf = (name: string) => {
  const row = screen.getByRole("link", { name }).closest("tr");
  if (!row) throw new Error(`No row ${name}`);
  return within(row);
};
const choose = async (user: ReturnType<typeof userEvent.setup>, name: string, item: string) => {
  await user.click(screen.getByRole("button", { name: `İşlemler: ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
};

describe("manage dashboards", () => {
  it("lists every dashboard with who made it and when it was opened", async () => {
    const made = await make("Takım");
    await renderDashboard(backend().context(), made.id);
    const user = await manage();
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent?.trim())).toEqual([
      "Pano Adı",
      "Açıklama",
      "Oluşturan",
      "Oluşturma Zamanı",
      "Düzenleyen",
      "Düzenleme Tarihi",
      "Son Erişim Tarihi",
    ]);
    const own = rowOf("Takım").getAllByRole("cell");
    expect(own[1]?.textContent).toBe("Weekly");
    expect(own[6]?.textContent).toMatch(/şimdi|önce/);
    const ready = rowOf("Kuruluşa Genel Bakış").getAllByRole("cell");
    expect(ready.slice(1).map((cell) => cell.textContent)).toEqual(Array(6).fill("-"));

    await user.selectOptions(screen.getByLabelText("Pano listesi"), "mine");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    await user.selectOptions(screen.getByLabelText("Pano listesi"), "all");
    await user.click(screen.getByRole("button", { name: /^Son Erişim Tarihi/ }));
    await user.click(screen.getByRole("button", { name: /^Son Erişim Tarihi/ }));
    expect(screen.getAllByRole("row")[1]?.textContent).toContain("Takım");
    await user.type(screen.getByRole("textbox", { name: "Ara" }), "takım");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    await user.selectOptions(screen.getByLabelText("Görünüm"), "grid");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("Yalnızca ben")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Görünüm"), "list");
  });

  it("renames, marks and deletes, and the trash gives both kinds back", async () => {
    const made = await make("Takım");
    let user = await manage();
    await choose(user, "Takım", "İsim Değiştir");
    const name = await screen.findByRole("textbox", { name: "Pano Adı" });
    await user.clear(name);
    await user.type(name, "Ekip");
    await user.click(screen.getByRole("button", { name: "Kaydet" }));
    await waitFor(async () =>
      expect((await list()).find(({ id }) => id === made.id)?.name).toBe("Ekip"),
    );
    user = await manage();
    await user.click(screen.getByRole("button", { name: "Ekip favorilere ekle" }));
    await waitFor(async () =>
      expect((await list()).find(({ id }) => id === made.id)?.favorite).toBe(true),
    );

    const view = await findDashboard(backend().context(), made.id);
    if (!view) throw new Error("No dashboard");
    const [first, ...others] = view.components;
    await saveDashboard(
      "org",
      { ...toInput(view), components: others },
      { id: made.id, expectedRevision: view.revision },
    );
    user = await trash();
    await user.click(screen.getByRole("tab", { name: "Bileşenler 1" }));
    const [, row] = screen.getAllByRole("row");
    expect(
      within(row as HTMLElement)
        .getAllByRole("cell")
        .at(-1)?.textContent,
    ).toBe("30");
    expect(row?.textContent).toContain("Ekip");
    await choose(user, "BUGÜNÜN MÜŞTERİ ADAYLARI", "Geri Yükle");
    await waitFor(async () =>
      expect((await findDashboard(backend().context(), made.id))?.components.at(-1)).toEqual(first),
    );

    user = await manage();
    await choose(user, "Ekip", "Sil");
    await user.click(await screen.findByRole("button", { name: "Sil" }));
    await waitFor(async () => expect((await list()).some(({ id }) => id === made.id)).toBe(false));
    await make("Ekip");
    user = await trash();
    await choose(user, "Ekip", "Geri Yükle");
    expect((await screen.findByRole("alert")).textContent).toContain("Bu adı artık başka");
    await choose(user, "Ekip", "Kalıcı Olarak Sil");
    await user.click(await screen.findByRole("button", { name: "Kalıcı Olarak Sil" }));
    await waitFor(async () =>
      expect(await dashboardTrash(backend().context())).toMatchObject({
        value: { dashboards: [] },
      }),
    );
  });

  it("brings a deleted ready-made dashboard back under its own name", async () => {
    let user = await manage();
    await choose(user, "Pazarlama Ölçümleri", "Sil");
    await user.click(await screen.findByRole("button", { name: "Sil" }));
    await waitFor(async () =>
      expect((await list()).some(({ id }) => id === "marketing-metrics")).toBe(false),
    );
    user = await trash();
    await choose(user, "Pazarlama Ölçümleri", "Geri Yükle");
    await waitFor(async () =>
      expect((await list()).some(({ id }) => id === "marketing-metrics")).toBe(true),
    );
  });

  it("keeps deleted components of a closed team module from who is not in it", async () => {
    const view = await findDashboard(backend().context(), "org-overview");
    if (!view) throw new Error("No dashboard");
    const kept = view.components.filter(
      ({ id }) => id !== "leadsThisMonth" && id !== "accountsThisMonth",
    );
    const saved = await saveDashboard(
      "org",
      { ...toInput(view), components: kept },
      { id: view.id, expectedRevision: view.revision },
    );
    expect(saved.ok).toBe(true);
    const titles = async () => {
      const found = await dashboardTrash(backend().context());
      return found.ok && found.value.components.map(({ title }) => title).sort();
    };
    holder.closed = ["Accounts"];
    expect(await titles()).toHaveLength(2);
    backend().signInAs("member");
    expect(await titles()).toEqual(["leadsThisMonth"]);
  });

  it("lets somebody who may only look see the list, and nothing deleted", async () => {
    backend().signInAs("member");
    Object.assign(backend().analytics, { manage: false, export: false });
    await manage();
    expect(screen.getByRole("link", { name: "Kuruluşa Genel Bakış" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^İşlemler/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Kısa Süre Önce Silinen" })).toBeNull();
    await trash();
    expect(screen.getByText("denied")).toBeTruthy();
  });

  it("opens one component by its address and marks it for one person", async () => {
    const context = backend().context();
    expect(await renderDashboard(context, "org-overview", "nothing")).toBeNull();
    expect((await favoriteComponent("org", "org-overview", "leadsBySource", true)).ok).toBe(true);
    show(await renderDashboard(context, "org-overview", "leadsBySource"));
    const card = await screen.findByRole("region", { name: "KAYNAĞA GÖRE MÜŞTERİ ADAYLARI" });
    expect(within(card).getByRole("img", { name: "Sık kullanılan" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "FİRMALAR BU AY" })).toBeNull();
    // The other components must not be lost by changing the one on screen.
    expect(screen.queryByRole("button", { name: "Bileşen Ekle" })).toBeNull();
  });
});
