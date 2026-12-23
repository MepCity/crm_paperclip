import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PortalAcceptPage from "@/app/portal/[slug]/accept/page";
import PortalNewCasePage from "@/app/portal/[slug]/Cases/new/page";
import PortalLoginPage from "@/app/portal/[slug]/login/page";
import PortalResetPage from "@/app/portal/[slug]/reset/page";
import { LanguageProvider } from "@/i18n/client-provider";
import { PortalContext } from "@/modules/external-portal/portal-context";
import { PortalNotFound } from "./portal-not-found";
import { PortalShell } from "./portal-shell";
import type { PortalSessionInfo } from "./types";

const mockPush = vi.fn();
const mockReplace = vi.fn();
let pathname = "/portal/customer-portal";
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
  }),
  useParams: () => ({
    slug: "customer-portal",
    module: "Cases",
    id: "case-123",
  }),
  usePathname: () => pathname,
}));

const mockLoginPortal = vi.fn();
const mockAcceptPortalInvite = vi.fn();
const mockRequestPortalReset = vi.fn();
const mockCompletePortalReset = vi.fn();
const mockLogoutPortal = vi.fn();
const mockFetchPortalRecords = vi.fn();
const mockFetchPortalRecord = vi.fn();
const mockCreatePortalRecord = vi.fn();
const mockUpdatePortalRecord = vi.fn();
const mockFetchPortalLists = vi.fn();

vi.mock("./portal-client", () => ({
  getPortalMe: vi.fn(),
  loginPortal: (...args: unknown[]) => mockLoginPortal(...args),
  acceptPortalInvite: (...args: unknown[]) => mockAcceptPortalInvite(...args),
  requestPortalReset: (...args: unknown[]) => mockRequestPortalReset(...args),
  completePortalReset: (...args: unknown[]) => mockCompletePortalReset(...args),
  logoutPortal: (...args: unknown[]) => mockLogoutPortal(...args),
  fetchPortalRecords: (...args: unknown[]) => mockFetchPortalRecords(...args),
  fetchPortalRecord: (...args: unknown[]) => mockFetchPortalRecord(...args),
  createPortalRecord: (...args: unknown[]) => mockCreatePortalRecord(...args),
  updatePortalRecord: (...args: unknown[]) => mockUpdatePortalRecord(...args),
  fetchPortalLists: (...args: unknown[]) => mockFetchPortalLists(...args),
  PortalApiError: class extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

const sampleSession: PortalSessionInfo = {
  user: {
    email: "portal.user@example.com",
    name: "Alex Customer",
    userTypeId: "ut-1",
    recordId: "cnt-1",
  },
  portal: {
    id: "p-1",
    name: "Acme Customer Portal",
    slug: "customer-portal",
  },
  userType: {
    id: "ut-1",
    name: "Standard Client",
    modules: {
      Contacts: {
        enabled: true,
        scope: "contact",
        actions: { view: true, edit: true, create: false },
        fields: [{ apiName: "Email", mode: "read" }],
      },
      Cases: {
        enabled: true,
        scope: "contact",
        actions: { view: true, edit: false, create: true },
        fields: [{ apiName: "Subject", mode: "edit" }],
      },
      Deals: {
        enabled: false,
        scope: "contact",
        actions: { view: false, edit: false, create: false },
        fields: [],
      },
    },
  },
};

function renderWithPortalContext(
  ui: React.ReactNode,
  session: PortalSessionInfo | null = sampleSession,
  facts: { portalName?: string; canMail?: boolean } = {},
) {
  const logout = vi.fn().mockImplementation(async () => {
    await mockLogoutPortal("customer-portal");
    mockPush("/portal/customer-portal/login");
  });

  return render(
    <PortalContext.Provider
      value={{
        slug: "customer-portal",
        ...facts,
        session,
        loading: false,
        refresh: vi.fn(),
        logout,
      }}
    >
      {ui}
    </PortalContext.Provider>,
  );
}

describe("External Portal Components", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchPortalLists.mockResolvedValue([]);
    window.history.replaceState(null, "", "/portal/customer-portal");
    pathname = "/portal/customer-portal";
  });

  afterEach(() => {
    cleanup();
  });

  describe("PortalShell", () => {
    it("renders portal brand, enabled nav modules, user name and sign out", () => {
      renderWithPortalContext(
        <PortalShell>
          <div data-testid="portal-content">Child Content</div>
        </PortalShell>,
      );

      // Brand
      expect(screen.getByTestId("portal-brand-link").textContent).toContain("Acme Customer Portal");

      // Enabled nav links (Contacts, Cases)
      expect(screen.getByTestId("portal-nav-Contacts")).toBeDefined();
      expect(screen.getByTestId("portal-nav-Cases")).toBeDefined();

      // Disabled module (Deals) must NOT appear in nav
      expect(screen.queryByTestId("portal-nav-Deals")).toBeNull();

      // User info and sign out button
      expect(screen.getByTestId("portal-user-name").textContent).toBe("Alex Customer");
      const logoutBtn = screen.getByTestId("portal-logout-button");
      expect(logoutBtn).toBeDefined();

      // Content
      expect(screen.getByTestId("portal-content")).toBeDefined();
    });

    it("clicking logout calls logoutPortal and redirects to login", async () => {
      renderWithPortalContext(
        <PortalShell>
          <div>Child</div>
        </PortalShell>,
      );

      fireEvent.click(screen.getByTestId("portal-logout-button"));
      await waitFor(() => {
        expect(mockLogoutPortal).toHaveBeenCalledWith("customer-portal");
      });
    });
  });

  describe("signed-out pages", () => {
    it("send a visitor without a session to sign in, with the page they wanted", () => {
      pathname = "/portal/customer-portal/Cases/7";
      window.history.replaceState(null, "", pathname);
      renderWithPortalContext(<PortalShell>child</PortalShell>, null);
      expect(mockReplace).toHaveBeenCalledWith(
        "/portal/customer-portal/login?next=%2Fportal%2Fcustomer-portal%2FCases%2F7",
      );
    });

    it("show the portal's own name and no second sign-in button", () => {
      pathname = "/portal/customer-portal/login";
      renderWithPortalContext(
        <PortalShell>
          <PortalLoginPage />
        </PortalShell>,
        null,
        { portalName: "Acme Customer Portal" },
      );
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Acme Customer Portal");
      expect(screen.queryByTestId("portal-login-nav-link")).toBeNull();
      expect(screen.queryByText(/MepCity/)).toBeNull();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it("open the wanted page after signing in, but only one of this portal", async () => {
      for (const [next, target] of [
        ["/portal/customer-portal/Cases", "/portal/customer-portal/Cases"],
        ["https://evil.example.test", "/portal/customer-portal"],
      ] as const) {
        window.history.replaceState(null, "", `?next=${encodeURIComponent(next)}`);
        mockLoginPortal.mockResolvedValueOnce({ user: {} });
        renderWithPortalContext(<PortalLoginPage />, null);
        fireEvent.change(screen.getByTestId("portal-login-email"), {
          target: { value: "a@example.com" },
        });
        fireEvent.change(screen.getByTestId("portal-login-password"), { target: { value: "x" } });
        fireEvent.click(screen.getByTestId("portal-login-submit"));
        await waitFor(() => expect(mockPush).toHaveBeenLastCalledWith(target));
        cleanup();
      }
    });

    it("promise no email when none can be sent", () => {
      renderWithPortalContext(<PortalResetPage />, null, { canMail: false });
      expect(screen.getByTestId("portal-reset-unavailable")).toBeDefined();
      expect(screen.queryByTestId("portal-reset-request-form")).toBeNull();
    });

    it("take the token out of the address", async () => {
      window.location.hash = "#t=token123";
      renderWithPortalContext(<PortalAcceptPage />, null);
      expect(await screen.findByTestId("portal-accept-form")).toBeDefined();
      expect(window.location.hash).toBe("");
    });
  });

  describe("PortalNotFound", () => {
    it("renders 404 message and home link", () => {
      render(<PortalNotFound slug="customer-portal" />);

      expect(screen.getByTestId("portal-not-found")).toBeDefined();
      expect(screen.getByText("404")).toBeDefined();
      expect(screen.getByText("Return to Portal Home").getAttribute("href")).toBe(
        "/portal/customer-portal",
      );
    });
  });

  describe("PortalLoginPage", () => {
    it("handles login submission and error display", async () => {
      mockLoginPortal.mockRejectedValueOnce(new Error("Invalid email or password."));

      renderWithPortalContext(<PortalLoginPage />, null);

      const emailInput = screen.getByTestId("portal-login-email");
      const passwordInput = screen.getByTestId("portal-login-password");
      const submitBtn = screen.getByTestId("portal-login-submit");

      fireEvent.change(emailInput, { target: { value: "test@example.com" } });
      fireEvent.change(passwordInput, { target: { value: "wrongpassword" } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(mockLoginPortal).toHaveBeenCalledWith("customer-portal", {
          email: "test@example.com",
          password: "wrongpassword",
        });
      });

      // Error message
      await waitFor(() => {
        expect(screen.getByTestId("portal-login-error").textContent).toContain(
          "Invalid email or password.",
        );
      });
    });
  });

  describe("PortalAcceptPage", () => {
    it("shows invalid state when hash has no token", () => {
      window.location.hash = "";
      renderWithPortalContext(<PortalAcceptPage />, null);

      expect(screen.getByTestId("portal-accept-invalid")).toBeDefined();
    });

    it("shows password form when valid token is in hash and submits", async () => {
      window.location.hash = "#t=token123456789012345678901234567890";
      mockAcceptPortalInvite.mockResolvedValueOnce({ user: { email: "alex@example.com" } });

      renderWithPortalContext(<PortalAcceptPage />, null);

      await waitFor(() => {
        expect(screen.getByTestId("portal-accept-form")).toBeDefined();
      });

      const pwd = screen.getByTestId("portal-accept-password");
      const confirm = screen.getByTestId("portal-accept-confirm");
      const submit = screen.getByTestId("portal-accept-submit");

      fireEvent.change(pwd, { target: { value: "SecureP@ssw0rd123" } });
      fireEvent.change(confirm, { target: { value: "SecureP@ssw0rd123" } });
      fireEvent.click(submit);

      await waitFor(() => {
        expect(mockAcceptPortalInvite).toHaveBeenCalledWith("customer-portal", {
          token: "token123456789012345678901234567890",
          password: "SecureP@ssw0rd123",
        });
      });
    });
  });

  describe("PortalResetPage", () => {
    it("submits request reset and shows confirmation message", async () => {
      window.location.hash = "";
      mockRequestPortalReset.mockResolvedValueOnce({ message: "ok" });

      renderWithPortalContext(<PortalResetPage />, null);

      const emailInput = screen.getByTestId("portal-reset-email");
      const submit = screen.getByTestId("portal-reset-submit");

      fireEvent.change(emailInput, { target: { value: "reset@example.com" } });
      fireEvent.click(submit);

      await waitFor(() => {
        expect(mockRequestPortalReset).toHaveBeenCalledWith("customer-portal", "reset@example.com");
      });

      await waitFor(() => {
        expect(screen.getByTestId("portal-reset-success").textContent).toContain(
          "If an account exists for this email, we have sent a link to reset the password.",
        );
      });
    });
  });

  describe("PortalNewCasePage", () => {
    it("neither shows nor sends a field the user type can only read", async () => {
      const userType = sampleSession.userType;
      if (!userType?.modules.Cases) throw new Error("No Cases config");
      mockCreatePortalRecord.mockResolvedValueOnce({ id: "case-1" });
      renderWithPortalContext(<PortalNewCasePage />, {
        ...sampleSession,
        userType: {
          ...userType,
          modules: {
            Cases: {
              ...userType.modules.Cases,
              fields: [
                { apiName: "Subject", mode: "edit" },
                { apiName: "Description", mode: "edit" },
                { apiName: "Priority", mode: "read" },
              ],
            },
          },
        },
      });

      await waitFor(() =>
        expect((screen.getByTestId("portal-case-submit") as HTMLButtonElement).disabled).toBe(
          false,
        ),
      );
      expect(screen.queryByTestId("portal-case-priority")).toBeNull();
      fireEvent.change(screen.getByTestId("portal-case-subject"), {
        target: { value: "Printer" },
      });
      fireEvent.change(screen.getByTestId("portal-case-description"), {
        target: { value: "It is on fire" },
      });
      fireEvent.click(screen.getByTestId("portal-case-submit"));

      await waitFor(() => {
        expect(mockCreatePortalRecord).toHaveBeenCalledWith(
          "customer-portal",
          "Cases",
          { Subject: "Printer", Description: "It is on fire" },
          "en",
        );
      });
    });

    it("offers the real options and narrows the list that follows another", async () => {
      const list = (apiName: string, options: [string, string][], extra = {}) => ({
        apiName,
        several: false,
        defaultValue: null,
        options: options.map(([storedValue, displayValue]) => ({ storedValue, displayValue })),
        ...extra,
      });
      mockFetchPortalLists.mockResolvedValue([
        list("Type", [
          ["Problem", "Sorun"],
          ["Question", "Soru"],
        ]),
        list(
          "Priority",
          [
            ["-None-", "-None-"],
            ["High", "Yüksek"],
            ["Medium", "Orta"],
          ],
          { dependsOn: { parent: "Type", values: { Problem: ["High"], Question: ["Medium"] } } },
        ),
      ]);
      mockCreatePortalRecord.mockResolvedValueOnce({ id: "case-1" });
      renderWithPortalContext(
        <LanguageProvider language="tr">
          <PortalNewCasePage />
        </LanguageProvider>,
      );
      const priority = (await screen.findByLabelText("Öncelik")) as HTMLSelectElement;
      const offered = () => [...priority.options].map((option) => option.textContent);
      expect(mockFetchPortalLists).toHaveBeenCalledWith("customer-portal", "Cases", "tr");
      await waitFor(() => expect(priority.value).toBe("Medium"));

      const type = screen.getByTestId("portal-case-type");
      fireEvent.change(type, { target: { value: "Problem" } });
      expect(offered()).toEqual(["-None-", "Yüksek"]);
      // The choice that no longer fits is gone before it is sent.
      expect(priority.value).toBe("-None-");
      fireEvent.change(priority, { target: { value: "High" } });
      fireEvent.change(screen.getByTestId("portal-case-subject"), { target: { value: "Yazıcı" } });
      fireEvent.click(screen.getByTestId("portal-case-submit"));
      await waitFor(() =>
        expect(mockCreatePortalRecord).toHaveBeenCalledWith(
          "customer-portal",
          "Cases",
          { Subject: "Yazıcı", Type: "Problem", Priority: "High" },
          "tr",
        ),
      );
    });

    it("says so when the options cannot be loaded, and still takes the case", async () => {
      mockFetchPortalLists.mockRejectedValue(new Error("down"));
      renderWithPortalContext(
        <LanguageProvider language="tr">
          <PortalNewCasePage />
        </LanguageProvider>,
      );
      expect(
        await screen.findByText("Formun seçenekleri yüklenemedi. Sayfayı yenileyin."),
      ).toBeTruthy();
      expect((screen.getByTestId("portal-case-submit") as HTMLButtonElement).disabled).toBe(false);
    });
  });
});
