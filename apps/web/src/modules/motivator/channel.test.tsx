import type { ChannelView, KpiView, MotivatorSetup, SlideView } from "@crm/core/motivator";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ChannelScreen } from "./channel-screen";
import { SettingsScreen } from "./settings-screen";

const { actions } = vi.hoisted(() => ({
  actions: { saveChannel: vi.fn(), loadChannel: vi.fn(), remove: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("./actions", () => actions);

type Language = "tr" | "en";
const show = (node: React.ReactNode, language: Language) =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider
        format={{ ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: ".", language }}
      >
        {node}
      </FormatProvider>
    </LanguageProvider>,
  );

const may = { from: "2026-05-01", to: "2026-05-31" };
const won: KpiView = {
  measure: "points",
  trend: [
    { from: "2026-04-01", to: "2026-04-30", points: 200 },
    { ...may, points: 150 },
  ],
  change: -25,
  users: [
    { id: "u", name: "Ada", points: 100, change: 50 },
    { id: "v", name: "Can", points: 25, change: null },
    { id: "w", name: "", points: 25, change: null },
  ],
  partial: false,
};
const number: SlideView = {
  ...{ kind: "kpi", name: "Kazanılan", unit: "month", seconds: 10 },
  view: won,
};
const board: SlideView = { ...number, kind: "leaderboard", name: "Satıcılar", seconds: 20 };
const channel = (slides: SlideView[]): ChannelView => ({
  ...{ id: "c", name: "Salon", currency: "TRY", at: "2026-05-20T09:00:00.000Z" },
  slides,
});
const shown = () => screen.getByRole("heading", { level: 2 }).textContent;
const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));

describe("the screen of a channel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    actions.loadChannel.mockResolvedValue({ ok: true, value: channel([number, board]) });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("shows every slide for its own time, over and over", async () => {
    show(<ChannelScreen orgSlug="acme" initial={channel([number, board])} />, "tr");
    expect(shown()).toBe("Kazanılan");
    expect(screen.getByText("önceki döneme göre")).toBeDefined();
    expect(screen.getByText("-%25", { exact: false })).toBeDefined();
    await pass(9);
    expect(shown()).toBe("Kazanılan");
    await pass(1);
    expect(shown()).toBe("Satıcılar");
    // Equal points share a place.
    expect(screen.getAllByRole("listitem").map((row) => row.textContent?.[0])).toEqual([
      "1",
      "2",
      "2",
    ]);
    expect(screen.getByText("Eski kullanıcı")).toBeDefined();
    await pass(19);
    expect(shown()).toBe("Satıcılar");
    await pass(1);
    expect(shown()).toBe("Kazanılan");
  });

  it("can be stopped and turned by hand", async () => {
    show(<ChannelScreen orgSlug="acme" initial={channel([number, board])} />, "en");
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await pass(30);
    expect(shown()).toBe("Kazanılan");
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(shown()).toBe("Satıcılar");
    expect(screen.getByText("2 of 2")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await pass(20);
    expect(shown()).toBe("Kazanılan");
  });

  it("reads the numbers again by itself, and keeps the last ones without a connection", async () => {
    const fresh = { ...won, trend: [{ ...may, points: 777 }] };
    actions.loadChannel.mockResolvedValue({
      ok: true,
      value: channel([{ ...number, view: fresh } as SlideView]),
    });
    show(<ChannelScreen orgSlug="acme" initial={channel([number])} />, "en");
    await pass(60);
    expect(actions.loadChannel).toHaveBeenCalledWith("acme", "c");
    expect(screen.getAllByText("777").length).toBeGreaterThan(0);
    actions.loadChannel.mockRejectedValue(new TypeError("Failed to fetch"));
    await pass(60);
    expect(screen.getByRole("status").textContent).toContain("No connection");
    expect(screen.getAllByText("777").length).toBeGreaterThan(0);
  });

  it.each([
    ["tr", "Bu kanal artık sizinle paylaşılmıyor."],
    ["en", "This channel is no longer shared with you."],
  ] as const)("shows no number once it is not shared any more (%s)", async (language, sentence) => {
    show(<ChannelScreen orgSlug="acme" initial={channel([number])} />, language);
    actions.loadChannel.mockResolvedValue({ ok: false, message: "Not found", fields: {} });
    await pass(60);
    expect(screen.getByRole("alert").textContent).toBe(sentence);
    expect(screen.queryByText("150")).toBeNull();
  });

  it.each([
    ["tr", "paylaşan kişinin bu sayıları görme yetkisi yok", "Gösterilecek bir şey kalmadı"],
    ["en", "may not see these numbers", "nothing left to show"],
  ] as const)("says why there are no numbers (%s)", (language, hidden, nothing) => {
    show(
      <ChannelScreen orgSlug="acme" initial={channel([{ ...number, view: null } as SlideView])} />,
      language,
    );
    expect(screen.getByText(new RegExp(hidden))).toBeDefined();
    cleanup();
    show(<ChannelScreen orgSlug="acme" initial={channel([])} />, language);
    expect(screen.getByText(new RegExp(nothing))).toBeDefined();
  });

  it("shows targets and games, with hidden numbers named as such", () => {
    show(
      <ChannelScreen
        orgSlug="acme"
        initial={channel([
          {
            ...{ kind: "target", name: "May", seconds: 10 },
            target: {
              ...{ id: "t", name: "May", kpi: "Won", measure: "points", unit: "month" },
              ...{ badge: "star", ...may },
              rows: [
                {
                  node: "company",
                  kind: "company",
                  name: "",
                  goal: 200,
                  achieved: 50,
                  state: null,
                },
                { node: "user:u", kind: "user", name: "Ada", goal: 5, achieved: null, state: null },
              ],
            },
          },
          {
            ...{ kind: "game", name: "Race", seconds: 10 },
            game: {
              ...{ kind: "users", state: "running", rounds: 2, measure: "points", ...may },
              round: { number: 2, ...may },
              rows: [{ id: "u", name: "Ada", rank: 1, points: null }],
            },
          },
        ])}
      />,
      "en",
    );
    expect(screen.getByRole("progressbar").getAttribute("value")).toBe("0.25");
    expect(screen.getByText("Hidden")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/Round 2/)).toBeDefined();
    expect(screen.getByText("Hidden")).toBeDefined();
  });
});

describe("the settings of channels", () => {
  const kpi: MotivatorSetup["kpis"][number] = {
    ...{ id: "k", name: "Won", module: "Deals", timeField: "Closing_Date", recipient: "Owner" },
    ...{ criteria: null, measure: "points", broken: false },
    points: { kind: "fixed", value: 1 },
  };
  const setup: MotivatorSetup = {
    ...{ enabled: true, manages: true, today: "2026-05-20", currency: "TRY" },
    ...{ targets: [], games: [], goals: [], teams: [], plans: [], roles: [] },
    channels: [{ id: "c", name: "Hall" }],
    kpis: [kpi, { ...kpi, id: "l", name: "Leads" }],
    people: [{ id: "u", name: "Ada", roleId: "r" }],
    screens: [
      {
        ...{ id: "c", name: "Hall", everyone: true, viewers: [], sharedBy: "u" },
        slides: [{ kind: "kpi", id: "k", unit: "month", seconds: 15 }],
      },
      {
        ...{ id: "d", name: "Board room", everyone: false, viewers: [], sharedBy: "x" },
        slides: [{ kind: "kpi", id: "k", unit: "month", seconds: 15 }],
      },
    ],
  };
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  const open = async (language: Language, tab: string) => {
    show(<SettingsScreen orgSlug="acme" initial={setup} modules={[]} />, language);
    await userEvent.click(screen.getByRole("tab", { name: tab }));
  };

  it("link only to the channels the person may watch", async () => {
    await open("en", "TV Channels");
    expect(screen.getByRole("link", { name: "Hall" }).getAttribute("href")).toBe("/screen/acme/c");
    expect(screen.queryByRole("link", { name: "Board room" })).toBeNull();
    expect(screen.getByRole("cell", { name: "Everyone" })).toBeDefined();
    expect(screen.getByRole("cell", { name: "Former user" })).toBeDefined();
  });

  it("make a channel of several slides in a chosen order", async () => {
    actions.saveChannel.mockResolvedValueOnce({
      ok: false,
      message: null,
      fields: { slides: ["seconds"] },
    });
    await open("tr", "TV Kanalları");
    await userEvent.click(screen.getByRole("button", { name: "Yeni Kanal" }));
    const inside = within(await screen.findByRole("dialog"));
    await userEvent.type(inside.getByRole("textbox", { name: /^Ad/ }), "Giriş");
    await userEvent.click(inside.getByRole("button", { name: "Slayt Ekle" }));
    await userEvent.selectOptions(
      inside.getByRole("combobox", { name: "Slayt 2 türü" }),
      "Sıralama",
    );
    await userEvent.selectOptions(inside.getByRole("combobox", { name: "İçerik 2" }), "Leads");
    await userEvent.selectOptions(inside.getByRole("combobox", { name: "Dönem 2" }), "Haftalık");
    const seconds = inside.getByRole("textbox", { name: "Süre 2 (saniye)" });
    await userEvent.clear(seconds);
    await userEvent.type(seconds, "3");
    await userEvent.click(inside.getByRole("button", { name: "Slayt 2 yukarı taşınsın" }));
    await userEvent.click(inside.getByRole("checkbox", { name: /herkes açabilsin/ }));
    await userEvent.click(inside.getByRole("button", { name: "Kaydet" }));
    expect(actions.saveChannel).toHaveBeenCalledWith("acme", null, {
      name: "Giriş",
      slides: [
        { kind: "leaderboard", id: "l", unit: "week", seconds: 3 },
        { kind: "kpi", id: "k", unit: "month", seconds: 15 },
      ],
      everyone: true,
      viewers: [],
    });
    expect((await inside.findByRole("alert")).textContent).toBe(
      "Slaytlar: 5 ile 600 saniye arasında bir değer girin.",
    );
  });
});
