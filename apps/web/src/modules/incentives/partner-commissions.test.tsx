import type { CommissionLine, IncentiveHome, PlanChoices } from "@crm/core/incentives";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { english } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { AudienceProvider } from "./audience";
import { CommissionsView } from "./commissions-view";
import { PlanWizard } from "./plan-wizard";
import { PlansView } from "./plans-view";
import { addressOf, filterFrom } from "./tabs";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  actions: {
    ...{ readCommission: vi.fn(), exportCommissions: vi.fn(), decide: vi.fn(), resubmit: vi.fn() },
    ...{ savePlan: vi.fn(), activatePlan: vi.fn(), endPlan: vi.fn(), removePlan: vi.fn() },
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const home: IncentiveHome = {
  manages: true,
  team: false,
  approvals: 0,
  currency: "TRY",
  today: "2026-05-20",
  userId: "boss",
};
const field = (apiName: string, label: string, dataType: string, module?: string) =>
  ({
    apiName,
    label,
    dataType,
    required: false,
    ...(module ? { lookup: { module } } : {}),
  }) as never;
const choices: PlanChoices = {
  modules: [
    {
      module: "Deals",
      fields: [
        field("Owner", "Deal Owner", "ownerlookup"),
        field("Partner_Company", "Partner Company", "lookup", "Partner_Companies"),
        field("Amount", "Amount", "currency"),
      ],
    },
    {
      module: "Quotes",
      fields: [
        field("Deal_Name", "Deal Name", "lookup", "Deals"),
        field("Grand_Total", "Grand Total", "currency"),
      ],
    },
  ],
  users: [{ id: uuid(1), name: "Ada" }],
  roles: [],
  groups: [],
  products: [],
  partners: {
    programs: [
      {
        id: uuid(5),
        name: "Bayiler",
        tiers: [
          { id: uuid(6), name: "Gümüş" },
          { id: uuid(7), name: "Altın" },
        ],
      },
    ],
    companies: [
      { id: "71", name: "Kuzey" },
      { id: "72", name: "Güney" },
    ],
  },
  currency: "TRY",
  today: "2026-05-20",
};
const show = (node: ReactNode, language: "tr" | "en" = "tr") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={{ ...DEFAULT_FORMAT, locale: "tr-TR", timeZone: "UTC" }}>
        <AudienceProvider audience="partners">{node}</AudienceProvider>
      </FormatProvider>
    </LanguageProvider>,
  );
beforeEach(() => {
  actions.savePlan.mockResolvedValue({ ok: true, value: { id: uuid(9), version: 1 } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("commissions of partners", () => {
  it("asks which partners earn, by program and tier or one by one", async () => {
    const user = userEvent.setup();
    show(<PlanWizard orgSlug="acme" plan={null} choices={choices} />);
    await user.type(screen.getByRole("textbox", { name: "Plan adı" }), "Altın bayiler");
    await user.click(screen.getByRole("button", { name: "2. Satış olayı" }));
    const earner = screen.getByRole("combobox", { name: "Komisyonu kazanan iş ortağı" });
    expect(within(earner).queryByRole("option", { name: /Sahibi/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "4. Komisyon yapısı" }));
    await user.click(screen.getByRole("button", { name: "5. İş ortakları" }));
    await user.click(screen.getByRole("checkbox", { name: "Altın" }));
    await user.click(screen.getByRole("button", { name: "Taslak olarak kaydet" }));
    expect(actions.savePlan).toHaveBeenLastCalledWith(
      "acme",
      null,
      expect.objectContaining({
        event: expect.objectContaining({ module: "Deals", recipientField: "Partner_Company" }),
        recipients: [],
        partners: { kind: "program", programId: uuid(5), tiers: [uuid(7)] },
      }),
      undefined,
    );
    expect(window.location.pathname).toBe(`/crm/acme/partner-commissions/plans/${uuid(9)}`);

    await user.click(screen.getByRole("radio", { name: "Seçilen iş ortağı firmaları" }));
    await user.click(screen.getByRole("button", { name: "6. Onay" }));
    // Nobody approves a commission of their own here.
    expect(screen.queryByRole("checkbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "7. Takvim ve başlatma" }));
    await user.click(screen.getByRole("button", { name: "Planı başlat" }));
    expect(screen.getByRole("alert").textContent).toContain(
      "İş ortakları: En az bir iş ortağı firması ekleyin.",
    );
  });

  it("names the partner behind the deal of a document", async () => {
    const user = userEvent.setup();
    show(<PlanWizard orgSlug="acme" plan={null} choices={choices} />, "en");
    await user.click(screen.getByRole("button", { name: "2. Sales event" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Module" }), "Quotes");
    const earner = screen.getByRole("combobox", { name: "Which partner earns the commission" });
    expect((earner as HTMLSelectElement).value).toBe("Deal_Name.Partner_Company");
    expect(
      within(earner).getByRole("option", { name: "Deal Name › Partner Company" }),
    ).toBeTruthy();
  });

  it("totals by partner, in the words of commissions", async () => {
    const user = userEvent.setup();
    const sums = { earned: 100, pending: 0, approved: 100, paid: 40, open: 60 };
    const row: CommissionLine = {
      id: "c",
      plan: { id: "p", name: "Bayi", code: "B" },
      recipient: { id: "71", name: "Kuzey" },
      module: "Deals",
      record: { id: "1", name: "Satış" },
      period: null,
      eventDay: "2026-05-15",
      base: 1000,
      ...sums,
      state: "approved",
      round: 1,
      decide: false,
    };
    show(
      <CommissionsView
        orgSlug="acme"
        tab="partners"
        home={home}
        filter={{ who: "partners" }}
        filters={{ plans: [], people: [{ id: "71", name: "Kuzey" }] }}
        summary={{
          ...sums,
          byPerson: [{ id: "71", name: "Kuzey", ...sums }],
          byPlan: [],
          trend: [],
        }}
        rows={[row]}
        count={1}
      />,
    );
    expect(screen.getByRole("region", { name: "İş ortaklarına göre" }).textContent).toContain(
      "Kuzey",
    );
    expect(document.body.textContent).not.toMatch(/\bprim/i);
    await user.selectOptions(screen.getByRole("combobox", { name: "İş ortağı" }), "71");
    expect(router.push).toHaveBeenCalledWith(
      "/crm/acme/partner-commissions?tab=partners&person=71",
    );
  });

  it("lists plans with their program", () => {
    show(
      <PlansView
        orgSlug="acme"
        plans={[
          {
            ...{ id: uuid(3), name: "Bayi", code: "B", type: "transaction", basis: "total" },
            ...{ module: "Deals", state: "active", from: "2026-05-01", to: "2026-12-31" },
            ...{ recipients: 0, program: "Bayiler: Altın", broken: false },
          } as never,
        ]}
      />,
    );
    expect(screen.getByText("Bayiler: Altın")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Yeni plan" }).getAttribute("href")).toBe(
      "/crm/acme/partner-commissions/plans/new",
    );
  });

  it("keeps the partner in the address", () => {
    const filter = filterFrom("partners", { person: "71", page: "2" });
    expect(filter).toMatchObject({ who: "partners", person: "71", page: 2 });
    expect(addressOf("acme", "partners", filter)).toBe(
      "/crm/acme/partner-commissions?tab=partners&person=71&page=2",
    );
    expect(filterFrom("partners", { person: "x' OR 1" }).person).toBeUndefined();
  });

  it("replaces only texts that incentives have", () => {
    const paths = (value: object, at = ""): string[] =>
      Object.entries(value).flatMap(([key, inner]) =>
        typeof inner === "string" ? [`${at}${key}`] : paths(inner as object, `${at}${key}.`),
      );
    const { incentives, partnerCommissions } = english;
    const known = new Set(paths(incentives));
    expect(paths(partnerCommissions.words).filter((path) => !known.has(path))).toEqual([]);
  });
});
