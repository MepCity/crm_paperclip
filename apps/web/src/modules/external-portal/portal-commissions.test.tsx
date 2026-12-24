import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { PortalApiError } from "./portal-client";
import { PortalCommissionsPage } from "./portal-commissions";
import { PortalContext } from "./portal-context";
import { PortalShell } from "./portal-shell";
import type { PortalCommissions, PortalSessionInfo } from "./types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/portal/bayi/commissions",
}));
const fetchPortalCommissions = vi.fn();
vi.mock("./portal-client", async (original) => ({
  ...(await original<typeof import("./portal-client")>()),
  fetchPortalCommissions: (...args: unknown[]) => fetchPortalCommissions(...args),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const session: PortalSessionInfo = {
  user: { email: "a@example.com", name: "Ada", recordId: "1", recordModule: "Partner_Contacts" },
  portal: { name: "Bayi" },
  userType: { modules: {} },
  commissions: true,
};
const answer: PortalCommissions = {
  ...{ currency: "TRY", count: 21, perPage: 20, pending: 50, approved: 100, paid: 100, open: 0 },
  rows: [
    {
      ...{ id: "1", day: "2026-05-15", period: null, name: "Büyük satış", amount: 100 },
      state: "approved",
      payouts: [{ id: "p", amount: 100, state: "paid", paidOn: "2026-05-20" }],
    },
    {
      ...{ id: "2", day: "2026-06-30", name: null, amount: 50, state: "pending", payouts: [] },
      period: { from: "2026-04-01", to: "2026-06-30" },
    },
  ],
};
const show = (language: "tr" | "en", of = session) =>
  render(
    <LanguageProvider language={language}>
      <PortalContext.Provider
        value={{ slug: "bayi", session: of, loading: false, refresh: vi.fn(), logout: vi.fn() }}
      >
        <PortalShell>
          <PortalCommissionsPage />
        </PortalShell>
      </PortalContext.Provider>
    </LanguageProvider>,
  );

describe("the commissions of a partner in the portal", () => {
  it("shows amounts and payouts, page by page", async () => {
    fetchPortalCommissions.mockResolvedValue(answer);
    show("tr");
    expect(await screen.findByRole("heading", { name: "Komisyonlar" })).toBeTruthy();
    const table = screen.getByRole("table").textContent;
    expect(table).toContain("Büyük satış");
    expect(table).toMatch(/₺100,00, 20 May 2026 tarihinde ödendi/);
    expect(table).toContain("1 Nis 2026 – 30 Haz 2026");
    expect(table).toContain("Onay bekliyor");
    expect(screen.getByRole("link", { name: "Komisyonlar" }).getAttribute("href")).toBe(
      "/portal/bayi/commissions",
    );
    await userEvent.setup().click(screen.getByRole("button", { name: "Daha eski" }));
    expect(fetchPortalCommissions).toHaveBeenLastCalledWith("bayi", 2);
  });

  it("is not in the menu without commissions, and says so when there is no such page", async () => {
    fetchPortalCommissions.mockRejectedValue(new PortalApiError(404, "Not found."));
    const { commissions: _none, ...without } = session;
    show("en", without);
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
    expect(screen.queryByRole("link", { name: "Commissions" })).toBeNull();
    expect(await screen.findByText("Page or Record Not Found")).toBeTruthy();
  });
});
