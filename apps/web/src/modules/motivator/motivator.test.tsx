import type { GameView, KpiModule, MotivatorHome, MotivatorSetup } from "@crm/core/motivator";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { GameScreen } from "./game-screen";
import { MotivatorHomeScreen } from "./home-screen";
import { SettingsScreen } from "./settings-screen";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  actions: {
    setEnabled: vi.fn(),
    saveKpi: vi.fn(),
    saveTarget: vi.fn(),
    saveTeam: vi.fn(),
    saveGame: vi.fn(),
    endGame: vi.fn(),
    remove: vi.fn(),
    loadKpiView: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

const may = { from: "2026-05-01", to: "2026-05-31" };
const home: MotivatorHome = {
  enabled: true,
  manages: false,
  today: "2026-05-20",
  currency: "TRY",
  channels: [],
  games: [
    {
      id: "g",
      name: "Mayıs yarışı",
      description: "",
      kind: "users",
      state: "running",
      ...may,
      rounds: 2,
    },
  ],
  targets: [
    {
      id: "t",
      name: "Mayıs hedefi",
      kpi: "Kazanılan",
      measure: "money",
      unit: "month",
      badge: "star",
      ...may,
      rows: [
        { node: "company", kind: "company", name: "", goal: 1000, achieved: null, state: null },
        { node: "user:u", kind: "user", name: "Ada", goal: 200, achieved: 50, state: "off_track" },
      ],
    },
  ],
};
const setup: MotivatorSetup = {
  ...home,
  manages: true,
  kpis: [
    {
      id: "k",
      name: "Kazanılan",
      module: "Deals",
      timeField: "Closing_Date",
      recipient: "Owner",
      criteria: null,
      points: { kind: "field", field: "Amount" },
      measure: "money",
      broken: false,
    },
  ],
  goals: [],
  screens: [],
  teams: [],
  plans: [
    {
      id: "g",
      name: "Mayıs yarışı",
      description: "",
      kind: "users",
      kpis: ["k"],
      participants: ["u", "v"],
      viewers: [],
      ...may,
      repeat: null,
      endedOn: null,
      state: "running",
    },
  ],
  people: [
    { id: "u", name: "Ada", roleId: "r" },
    { id: "v", name: "Can", roleId: "r" },
  ],
  roles: [{ id: "r", name: "Satış" }],
};
const field = (apiName: string, label: string, dataType: string) =>
  ({ apiName, label, dataType, required: false }) as never;
const modules: KpiModule[] = [
  {
    module: "Deals",
    fields: [
      field("Owner", "Deal Owner", "ownerlookup"),
      field("Created_Time", "Created Time", "datetime"),
      field("Closing_Date", "Closing Date", "date"),
      field("Amount", "Amount", "currency"),
      field("Stage", "Stage", "picklist"),
    ],
  },
];
const show = (node: ReactNode, language: "tr" | "en" = "tr") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider
        format={{ ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: ".", language }}
      >
        {node}
      </FormatProvider>
    </LanguageProvider>,
  );
const settings = (initial = setup, language: "tr" | "en" = "tr") =>
  show(<SettingsScreen orgSlug="acme" initial={initial} modules={modules} />, language);

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true, value: setup });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the page of a person", () => {
  it("shows targets, hides what may not be seen and explains empty lists", async () => {
    show(<MotivatorHomeScreen orgSlug="acme" home={home} achievements={[]} />);
    const target = screen.getByRole("region", { name: "Mayıs hedefi" });
    expect(within(target).getByText("Tüm şirket")).toBeDefined();
    expect(within(target).getByText("Gizli").title).toContain("yetkiniz yok");
    expect(within(target).getByText("Geride")).toBeDefined();
    expect(within(target).getByRole("progressbar").getAttribute("value")).toBe("0.25");
    expect(screen.getByRole("link", { name: "Mayıs yarışı" }).getAttribute("href")).toBe(
      "/crm/acme/motivator/g",
    );
    expect(screen.queryByRole("link", { name: "Motivator Ayarları" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Başarılar" }));
    expect(screen.getByText(/Henüz rozet veya kupa yok/)).toBeDefined();
  });

  it("names badges and trophies with their winners", async () => {
    show(
      <MotivatorHomeScreen
        orgSlug="acme"
        home={home}
        achievements={[
          {
            ...{ kind: "badge", name: "May", badge: "rocket", round: null, node: "user:u" },
            ...{ holder: "Ada", points: 5, measure: "points", ...may },
          },
          {
            ...{ kind: "trophy", name: "Race", badge: null, round: 2, node: "user:u" },
            ...{ holder: "Ada", points: null, measure: "points", ...may },
          },
        ]}
      />,
      "en",
    );
    await userEvent.click(screen.getByRole("tab", { name: "Achievements" }));
    expect(screen.getByText("Rocket badge: May")).toBeDefined();
    expect(screen.getByText("Trophy: Race, round 2")).toBeDefined();
    const board = screen.getByRole("region", { name: "Top winners" });
    expect(within(board).getByRole("cell", { name: "2" })).toBeDefined();
  });
});

it("shows the scoreboard by round and over all of them", async () => {
  const row = (id: string, name: string, rank: number, points: number, own = false) => ({
    ...{ id, name, rank, points, own },
    byKpi: own ? [points - 5, 5] : null,
  });
  const game: GameView = {
    ...(home.games[0] as (typeof home.games)[number]),
    kpis: [
      { id: "k", name: "Kazanılan", measure: "money" },
      { id: "c", name: "Fırsat", measure: "points" },
    ],
    played: [
      { ...may, round: 2, running: true, rows: [row("u", "Ada", 1, 105, true)] },
      { ...may, round: 1, running: false, rows: [row("v", "Can", 1, 300)] },
    ],
    overall: [row("v", "Can", 1, 320), row("u", "Ada", 2, 110, true)],
  };
  show(<GameScreen orgSlug="acme" game={game} currency="TRY" />);
  expect(screen.getByText("Siz")).toBeDefined();
  expect(screen.getByText("105")).toBeDefined();
  const round = screen.getByRole("combobox", { name: "Tur" });
  await userEvent.selectOptions(round, "1");
  expect(screen.getByText("300")).toBeDefined();
  expect(screen.getAllByText("Gizli")).toHaveLength(2);
  await userEvent.selectOptions(round, "all");
  expect(screen.getByText("320")).toBeDefined();
});

describe("the settings", () => {
  it("explain themselves while the area is off", async () => {
    settings({ ...setup, enabled: false }, "en");
    await userEvent.click(screen.getByRole("button", { name: "Enable Motivator" }));
    expect(actions.setEnabled).toHaveBeenCalledWith("acme", true);
    expect(await screen.findByRole("tab", { name: "KPIs" })).toBeDefined();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("make a KPI from a field and keep the form open when it is refused", async () => {
    actions.saveKpi.mockResolvedValueOnce({
      ok: false,
      message: null,
      fields: { name: ["taken"] },
    });
    settings();
    await userEvent.click(screen.getByRole("button", { name: "Yeni Ölçüt" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByRole("textbox", { name: /Ad/ }), "Tutar");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Bir alanın değeri" }));
    await userEvent.selectOptions(within(dialog).getByRole("combobox", { name: "Alan" }), "Amount");
    await userEvent.click(within(dialog).getByRole("button", { name: "Kaydet" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Ad: Bu ad kullanılıyor.");
    expect(actions.saveKpi).toHaveBeenCalledWith("acme", null, {
      name: "Tutar",
      module: "Deals",
      timeField: "Created_Time",
      recipient: "Owner",
      criteria: null,
      points: { kind: "field", field: "Amount" },
    });
  });

  it("make a target for several holders", async () => {
    settings();
    await userEvent.click(screen.getByRole("tab", { name: "Hedefler" }));
    await userEvent.click(screen.getByRole("button", { name: "Yeni Hedef" }));
    const dialog = await screen.findByRole("dialog");
    const inside = within(dialog);
    await userEvent.type(inside.getByRole("textbox", { name: /Ad/ }), "Haziran");
    await userEvent.type(inside.getByRole("spinbutton", { name: "Hedef 1" }), "500");
    await userEvent.click(inside.getByRole("button", { name: "Hedef Sahibi Ekle" }));
    await userEvent.selectOptions(
      inside.getByRole("combobox", { name: "Hedef sahibi 2" }),
      "Kullanıcı: Ada",
    );
    await userEvent.type(
      inside.getByRole("spinbutton", { name: "Hedef 2" }),
      "50,5".replace(",", "."),
    );
    await userEvent.click(inside.getByRole("button", { name: "Kaydet" }));
    expect(actions.saveTarget.mock.calls[0]?.[2]).toMatchObject({
      kpiId: "k",
      unit: "month",
      entries: [
        { node: "company", amount: 500 },
        { node: "user:u", amount: 50.5 },
      ],
    });
  });

  it("end a running game only after a question", async () => {
    settings();
    await userEvent.click(screen.getByRole("tab", { name: "Oyunlar" }));
    expect(screen.queryByRole("button", { name: /^Sil/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Bitir: Mayıs yarışı" }));
    expect(actions.endGame).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Bitir" }));
    expect(actions.endGame).toHaveBeenCalledWith("acme", "g");
  });
});
