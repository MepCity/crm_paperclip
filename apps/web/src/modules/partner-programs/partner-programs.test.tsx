import type { PartnerPortalView, ProgramView } from "@crm/core/partners";
import { DEFAULT_REGISTRATION_SETTINGS } from "@crm/core/partners/registration-model";
import { moduleFields } from "@crm/core/portals/matrix";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { PartnerPortalPanel } from "./portal-panel";
import { ProgramScreen } from "./program-view";
import { RegistrationReview } from "./registration-review";
import { RegistrationSettingsForm } from "./registration-settings";

const server = vi.hoisted(() => ({
  decideTier: vi.fn(),
  savePortalGroup: vi.fn(),
  invitePartner: vi.fn(),
  partnerLink: vi.fn(),
  registrationReview: vi.fn(),
  decideRegistration: vi.fn(),
  saveRegistrationSettings: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("./actions", () => ({
  decideTier: server.decideTier,
  findFreeCompanies: vi.fn(async () => ({ ok: true, value: [] })),
}));
vi.mock("./portal-actions", () => ({
  savePortalGroup: server.savePortalGroup,
  invitePartner: server.invitePartner,
  partnerLink: server.partnerLink,
}));
vi.mock("./review-actions", () => ({
  registrationReview: server.registrationReview,
  decideRegistration: server.decideRegistration,
  saveRegistrationSettings: server.saveRegistrationSettings,
  findRegistrationAccounts: vi.fn(),
}));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [SILVER, GOLD] = [uuid(1), uuid(2)] as const;
const span = { from: "2026-05-01", to: "2026-05-31" };
const outcome = (value: number, met: boolean) => ({
  ...span,
  tiers: [
    { tierId: SILVER, met: true, requirements: [] },
    { tierId: GOLD, met, requirements: [{ requirementId: uuid(9), value, met }] },
  ],
});
const view: ProgramView = {
  program: {
    id: uuid(5),
    name: "Resellers",
    description: "",
    kind: "tiered",
    status: "active",
    cycle: "month",
    startMonth: 1,
    stayCycles: 1,
    portalByTier: false,
    benefits: [],
    tiers: [
      { id: SILVER, name: "Silver", match: "all", requirements: [] },
      {
        id: GOLD,
        name: "Gold",
        match: "all",
        requirements: [
          {
            id: uuid(9),
            name: "Won deals",
            description: "",
            module: "Deals",
            criteria: null,
            count: "count",
            field: null,
            dateField: "Closing_Date",
            min: 3,
            max: null,
          },
        ],
      },
    ],
  },
  currency: "TRY",
  broken: [],
  events: [],
  partners: [
    {
      companyId: "7",
      programId: uuid(5),
      tierId: SILVER,
      status: "active",
      tierSince: "2026-01-01",
      name: "North",
      current: outcome(1, false),
      past: [outcome(4, true)],
      advice: { kind: "raise", tierId: GOLD },
    },
  ],
};
const portal: PartnerPortalView = {
  portal: { name: "Partners", slug: "north", active: true },
  byTier: false,
  groups: [{ tierId: null, tier: "", modules: {}, saved: false }],
  users: [],
  contacts: [{ id: "8", name: "Ada", email: "ada@example.test", company: "North" }],
};
const show = (children: ReactNode, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
    </LanguageProvider>,
  );

beforeEach(() => {
  for (const one of Object.values(server)) one.mockReset().mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("partner programs", () => {
  it("shows where a partner stands and leaves the tier to a person", async () => {
    const user = userEvent.setup();
    show(<ProgramScreen orgSlug="acme" view={view} form={{ modules: [], people: [] }} />);
    const row = screen.getByRole("row", { name: /North/ });
    expect(within(row).getByText("Won deals:", { exact: false })).toBeTruthy();
    await user.click(within(row).getByRole("button", { name: "Decide on North" }));
    const dialog = await screen.findByRole("dialog");
    // The advice is chosen beforehand, and nothing happens without the answer.
    expect((within(dialog).getByRole("combobox") as HTMLSelectElement).value).toBe(GOLD);
    expect(server.decideTier).not.toHaveBeenCalled();
    const buttons = within(dialog).getAllByRole("button");
    await user.click(buttons.at(-1) as HTMLElement);
    expect(server.decideTier).toHaveBeenCalledWith("acme", uuid(5), "7", {
      from: SILVER,
      to: GOLD,
      note: "",
    });
  });

  it("saves what partners see, with what a registration needs, and five modules at most", async () => {
    const user = userEvent.setup();
    show(<PartnerPortalPanel orgSlug="acme" programId={uuid(5)} tiered={false} view={portal} />);
    const box = (name: string) => screen.getByRole("checkbox", { name });
    for (const name of ["Deal Registrations", "Deals", "Leads", "Accounts", "Partner Companies"])
      await user.click(box(name));
    expect((box("Partner Contacts") as HTMLInputElement).disabled).toBe(true);
    const field = (name: string) =>
      screen.getByRole("combobox", { name, hidden: true }) as HTMLSelectElement;
    // Without the customer's name nothing could be registered.
    expect([...field("Deal Registrations: Customer Company").options].map((o) => o.value)).toEqual([
      "edit",
    ]);
    await user.selectOptions(field("Deal Registrations: Website"), "hidden");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const [, , tier, modules] = server.savePortalGroup.mock.calls[0] ?? [];
    expect(tier).toBeNull();
    expect(Object.keys(modules)).toHaveLength(5);
    const names = modules.Deal_Registrations.fields.map((one: { apiName: string }) => one.apiName);
    expect(names).toContain("Status");
    for (const name of ["Website", "Review_Comment", "Registered_Account", "Owner"])
      expect(names).not.toContain(name);
  });

  it("invites a contact and shows the link while no mail leaves", async () => {
    server.invitePartner.mockResolvedValue({ ok: true, value: "id" });
    server.partnerLink.mockResolvedValue({ ok: true, value: "https://crm.test/portal/x#t=abc" });
    const user = userEvent.setup();
    show(
      <PartnerPortalPanel orgSlug="acme" programId={uuid(5)} tiered={false} view={portal} />,
      "tr",
    );
    await user.click(screen.getByRole("button", { name: "İş ortağı kişisini davet et" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "İş ortağı kişisini davet et" }));
    expect(server.invitePartner).toHaveBeenCalledWith("acme", uuid(5), "8");
    expect(await screen.findByText("https://crm.test/portal/x#t=abc")).toBeTruthy();
  });
});

describe("deal registration", () => {
  const review = {
    seen: "2026-05-01T10:00:00.000Z",
    customer: "Acme",
    existing: false,
    conflicts: [{ module: "Accounts", id: "3", name: "ACME", why: ["company"] }],
    concealed: 2,
  };

  it("tells a reviewer what is known and asks for a reason to reject", async () => {
    server.registrationReview.mockResolvedValue({ ok: true, value: review });
    const user = userEvent.setup();
    show(<RegistrationReview orgSlug="acme" recordId="1" />);
    expect((await screen.findByRole("link", { name: "ACME" })).getAttribute("href")).toContain("3");
    expect(screen.getByText("2 more matches you have no access to.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", { name: "Reject" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await user.selectOptions(within(dialog).getByRole("combobox"), "Already our customer");
    await user.click(send);
    expect(server.decideRegistration).toHaveBeenCalledWith("acme", "1", {
      approve: false,
      reason: "Already our customer",
      comment: "",
      seen: review.seen,
    });
  });

  it("shows nothing to someone who decides nothing", async () => {
    server.registrationReview.mockResolvedValue({ ok: true, value: null });
    const { container } = show(<RegistrationReview orgSlug="acme" recordId="1" />);
    await waitFor(() => expect(server.registrationReview).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("saves the checks, the reviewers and the fields", async () => {
    const user = userEvent.setup();
    const fields = (module: string, names: string[]) =>
      moduleFields(module).filter((f) => names.includes(f.apiName));
    show(
      <RegistrationSettingsForm
        orgSlug="acme"
        form={{
          settings: DEFAULT_REGISTRATION_SETTINGS,
          sources: fields("Deal_Registrations", ["Customer_Company", "Phone", "Description"]),
          targets: {
            Accounts: fields("Accounts", ["Account_Name", "Description"]),
            Deals: fields("Deals", ["Deal_Name"]),
          },
          people: [{ id: uuid(3), name: "Ada" }],
        }}
      />,
    );
    await user.click(screen.getByRole("checkbox", { name: "Same phone number" }));
    await user.click(screen.getByRole("checkbox", { name: "Ada" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Account: Description" }),
      "Description",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    const saved = server.saveRegistrationSettings.mock.calls[0]?.[1];
    expect(saved).toMatchObject({
      checks: ["company", "email", "domain"],
      reviewers: [uuid(3)],
      mapping: { Accounts: { Account_Name: "Customer_Company", Description: "Description" } },
    });
  });
});
