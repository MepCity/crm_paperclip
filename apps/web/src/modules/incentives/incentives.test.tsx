import type {
  CommissionLine,
  CommissionView,
  IncentiveHome,
  PlanChoices,
} from "@crm/core/incentives";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ApprovalsView } from "./commission-table";
import { CommissionsView } from "./commissions-view";
import { PaymentsView } from "./payments-view";
import { PlanWizard } from "./plan-wizard";
import { addressOf, filterFrom } from "./tabs";

const { router, actions, saveBlob } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  actions: {
    readCommission: vi.fn(),
    exportCommissions: vi.fn(),
    decide: vi.fn(),
    approveMany: vi.fn(),
    resubmit: vi.fn(),
    setPaid: vi.fn(),
    savePlan: vi.fn(),
    activatePlan: vi.fn(),
  },
  saveBlob: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const home: IncentiveHome = {
  manages: true,
  team: true,
  approvals: 1,
  currency: "TRY",
  today: "2026-05-20",
  userId: "boss",
};
const line: CommissionLine = {
  id: "c",
  plan: { id: "p", name: "Satış primi", code: "S-1" },
  recipient: { id: "u", name: "Ada" },
  module: "Deals",
  record: { id: "1", name: "Büyük satış" },
  period: null,
  eventDay: "2026-05-15",
  base: 12_000,
  earned: 840,
  pending: 440,
  approved: 400,
  paid: 0,
  state: "pending",
  round: 2,
  decide: true,
};
const view: CommissionView = {
  ...line,
  detail: {
    sets: [
      {
        set: "",
        base: 12_000,
        quantity: 1,
        amount: 840,
        parts: [{ from: 10_000, to: 50_000, used: 12_000, value: 7, amount: 840 }],
      },
    ],
  },
  percent: [true],
  entries: [
    {
      id: "e",
      kind: "adjustment",
      amount: 440,
      base: 12_000,
      earned: 840,
      state: "pending",
      at: "2026-05-16T09:00:00Z",
    },
  ],
  seats: [
    { step: 0, seat: "boss", holder: "boss", state: "open", seatName: "Can", holderName: "Can" },
  ],
  payments: [],
  history: [
    { id: "h", kind: "adjustment", actor: null, at: "2026-05-16T09:00:00Z", data: { amount: 440 } },
  ],
  resubmit: false,
  people: [{ id: "eve", name: "Eve" }],
};
const field = (apiName: string, label: string, dataType: string) =>
  ({ apiName, label, dataType, required: false }) as never;
const choices: PlanChoices = {
  modules: [
    {
      module: "Deals",
      fields: [
        field("Owner", "Deal Owner", "ownerlookup"),
        field("Amount", "Amount", "currency"),
        field("Closing_Date", "Closing Date", "date"),
      ],
    },
    {
      module: "Invoices",
      fields: [field("Owner", "Owner", "ownerlookup"), field("Grand_Total", "Total", "currency")],
    },
  ],
  users: [{ id: "00000000-0000-4000-8000-000000000001", name: "Ada" }],
  roles: [{ id: "00000000-0000-4000-8000-000000000002", name: "Satış" }],
  groups: [],
  products: [{ id: "7", name: "Kalem" }],
  currency: "TRY",
  today: "2026-05-20",
};

const show = (node: ReactNode, language: "tr" | "en" = "tr") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={{ ...DEFAULT_FORMAT, locale: "tr-TR", timeZone: "UTC" }}>
        {node}
      </FormatProvider>
    </LanguageProvider>,
  );
beforeEach(() => {
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true, value: null });
  actions.readCommission.mockResolvedValue({ ok: true, value: view });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const money = (text: string) => new RegExp(text.replaceAll(".", "\\."));

describe("incentives", () => {
  it("explains an amount and decides on what was looked at", async () => {
    const user = userEvent.setup();
    show(<ApprovalsView orgSlug="acme" home={home} rows={[line]} count={1} />);
    await user.click(screen.getByRole("button", { name: "Ada, Büyük satış ayrıntılarını aç" }));
    const dialog = await screen.findByRole("dialog", { name: "Ada – Satış primi" });
    const calculation = within(dialog).getByRole("region", { name: "Hesaplama" });
    expect(calculation.textContent).toContain("%7");
    expect(calculation.textContent).toMatch(money("840,00"));
    expect(dialog.textContent).toMatch(/Satış değişti, fark .*440,00/);
    await user.type(within(dialog).getByRole("textbox", { name: "Açıklama" }), "Uygun");
    await user.click(within(dialog).getByRole("button", { name: "Onayla" }));
    expect(actions.decide).toHaveBeenCalledWith("acme", "c", {
      round: 2,
      decision: "approve",
      comment: "Uygun",
    });
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });

  it("approves several at once and says what was left", async () => {
    actions.approveMany.mockResolvedValue({ ok: true, value: 1 });
    const user = userEvent.setup();
    show(<ApprovalsView orgSlug="acme" home={home} rows={[line]} count={1} />);
    await user.click(screen.getByRole("checkbox", { name: "Tümünü seç" }));
    await user.click(screen.getByRole("button", { name: "Seçilenleri onayla (1)" }));
    expect(actions.approveMany).toHaveBeenCalledWith("acme", [{ id: "c", round: 2 }]);
    expect((await screen.findByRole("alert")).textContent).toContain("1 prim onaylanamadı");
  });

  it("hides the amount of a sale the viewer may not see, also in the file", async () => {
    const hidden = { ...line, base: null };
    actions.exportCommissions.mockResolvedValue({ ok: true, value: [hidden] });
    const user = userEvent.setup();
    const sums = { earned: 840, pending: 440, approved: 400, paid: 0, open: 400 };
    show(
      <CommissionsView
        orgSlug="acme"
        tab="team"
        home={home}
        filter={{ who: "team" }}
        filters={{ plans: [{ id: "p", name: "Satış primi" }], people: [{ id: "u", name: "Ada" }] }}
        summary={{
          ...sums,
          byPerson: [{ id: "u", name: "Ada", ...sums }],
          byPlan: [{ id: "p", name: "Satış primi", ...sums }],
          trend: [{ month: "2026-05", ...sums }],
        }}
        rows={[hidden]}
        count={1}
      />,
    );
    expect(screen.getByText("Gizli")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Aylara göre" }).textContent).toContain("Mayıs 2026");
    await user.selectOptions(screen.getByRole("combobox", { name: "Kişi" }), "u");
    expect(router.push).toHaveBeenCalledWith("/crm/acme/incentives?tab=team&person=u");
    await user.click(screen.getByRole("button", { name: "CSV olarak dışa aktar" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalled());
    const [blob, name] = saveBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe("Primler.csv");
    const text = await blob.text();
    expect(text).toContain("Ada,Satış primi,S-1,Büyük satış,Gizli");
    expect(text).not.toContain("12.000");
  });

  it("marks payments as paid for managers only", async () => {
    const payment = {
      id: "pay",
      commissionId: "c",
      plan: line.plan,
      recipient: line.recipient,
      amount: 400,
      state: "open" as const,
      paidOn: null,
      note: "",
      at: "2026-05-16T09:00:00Z",
    };
    const user = userEvent.setup();
    const { unmount } = show(<PaymentsView orgSlug="acme" home={home} payments={[payment]} />);
    await user.click(screen.getByRole("checkbox", { name: /Ada/ }));
    await user.type(screen.getByRole("textbox", { name: "Not" }), "Mayıs");
    await user.click(screen.getByRole("button", { name: "Ödendi olarak işaretle (1)" }));
    expect(actions.setPaid).toHaveBeenCalledWith("acme", ["pay"], {
      paid: true,
      note: "Mayıs",
      paidOn: "2026-05-20",
    });
    unmount();
    show(<PaymentsView orgSlug="acme" home={{ ...home, manages: false }} payments={[payment]} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Ödendi olarak/ })).toBeNull();
  });
});

describe("the plan wizard", () => {
  it("names what is missing and works out an example", async () => {
    const user = userEvent.setup();
    show(<PlanWizard orgSlug="acme" plan={null} choices={choices} />);
    expect(screen.getAllByRole("button", { name: /^\d\. / })).toHaveLength(7);
    await user.type(screen.getByRole("textbox", { name: "Plan adı" }), "Yeni");
    await user.click(screen.getByRole("button", { name: "4. Prim yapısı" }));
    await user.click(screen.getByRole("radio", { name: "Kademeli dilimli" }));
    await user.click(screen.getByRole("button", { name: "Kademe ekle" }));
    await user.type(screen.getByRole("textbox", { name: "Üst sınır 1" }), "10.000");
    await user.type(screen.getByRole("textbox", { name: "Değer 1" }), "5");
    await user.type(screen.getByRole("textbox", { name: "Değer 2" }), "7,5");
    await user.type(screen.getByRole("textbox", { name: "Örnek: Satış tutarı" }), "30.000");
    // 10,000 at 5 % and 20,000 at 7.5 %.
    expect(screen.getByRole("status").textContent).toMatch(money("2.000,00"));
    await user.click(screen.getByRole("button", { name: "7. Takvim ve başlatma" }));
    await user.click(screen.getByRole("button", { name: "Planı başlat" }));
    const alert = screen.getByRole("alert").textContent;
    expect(alert).toContain("Plan bilgileri: Plan kodu girin.");
    expect(alert).toContain("Satış olayı: Koşullar eksik");
    expect(alert).toContain("Alıcılar: En az bir alıcı ekleyin.");
    expect(alert).toContain("Onay: En az bir onaylayan ekleyin.");
    expect(actions.savePlan).not.toHaveBeenCalled();
  });

  it("stores a draft at any step and keeps to modules with products", async () => {
    actions.savePlan.mockResolvedValue({ ok: true, value: { id: "p", version: 1 } });
    const user = userEvent.setup();
    show(<PlanWizard orgSlug="acme" plan={null} choices={choices} />, "en");
    await user.type(screen.getByRole("textbox", { name: "Plan name" }), "Products");
    await user.click(screen.getByRole("radio", { name: "The line items of the record" }));
    await user.click(screen.getByRole("button", { name: "Save as Draft" }));
    expect((await screen.findByRole("status")).textContent).toBe("Saved.");
    expect(actions.savePlan).toHaveBeenCalledWith(
      "acme",
      null,
      expect.objectContaining({
        name: "Products",
        basis: "items",
        event: expect.objectContaining({ module: "Invoices", itemsField: "Invoiced_Items" }),
      }),
      undefined,
    );
    await user.click(screen.getByRole("button", { name: "2. Sales event" }));
    const modules = screen.getByRole("combobox", { name: "Module" });
    expect(within(modules).getAllByRole("option")).toHaveLength(1);
  });

  it("shows the rules of a running plan and changes only its people, approval and end", async () => {
    const user = userEvent.setup();
    const person = { kind: "user" as const, id: choices.users[0]?.id ?? "" };
    show(
      <PlanWizard
        orgSlug="acme"
        choices={choices}
        plan={{
          id: "p",
          version: 3,
          state: "active",
          history: [],
          name: "Satış primi",
          code: "S-1",
          description: "",
          type: "transaction",
          basis: "total",
          event: {
            module: "Deals",
            when: "both",
            criteria: { field: "Amount", comparator: "greater_than", value: 0 } as never,
            dateField: null,
            recipientField: "Owner",
            amountField: "Amount",
            itemsField: null,
            itemAmount: "Net_Total",
          },
          adjustment: {
            days: 30,
            from: "event",
            clawback: { kind: "unmet" },
            clawbackApproval: true,
          },
          quota: null,
          sets: [
            {
              name: "",
              products: null,
              structure: { kind: "fixed", value: "percent", amount: 5, tiers: [] },
            },
          ],
          recipients: [person],
          approval: {
            steps: [{ ...person, mode: "any" }],
            method: "all",
            order: "sequential",
            allowSelf: false,
          },
          from: "2026-05-01",
          to: "2026-12-31",
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "4. Prim yapısı" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(/%5/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "5. Alıcılar" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: /Prim kazanabilecek/ }),
      `role:${choices.roles[0]?.id}`,
    );
    await user.click(screen.getByRole("button", { name: "Kaydet" }));
    expect(actions.savePlan).toHaveBeenCalledWith(
      "acme",
      "p",
      expect.objectContaining({ recipients: [person, { kind: "role", id: choices.roles[0]?.id }] }),
      3,
    );
  });
});

describe("addresses", () => {
  it("keep a filter and drop what they do not know", () => {
    const plan = "00000000-0000-4000-8000-000000000001";
    const filter = filterFrom("team", {
      plan,
      state: "pending",
      from: "2026-05-01",
      to: "yesterday",
      person: "x' OR 1",
      page: "2",
    });
    expect(filter).toEqual({
      who: "team",
      planId: plan,
      state: "pending",
      from: "2026-05-01",
      page: 2,
    });
    expect(addressOf("acme", "team", filter)).toBe(
      `/crm/acme/incentives?tab=team&plan=${plan}&state=pending&from=2026-05-01&page=2`,
    );
  });
});
