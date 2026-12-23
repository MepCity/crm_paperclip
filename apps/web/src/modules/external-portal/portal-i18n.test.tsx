import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PortalLoginPage from "@/app/portal/[slug]/login/page";
import { LanguageProvider } from "@/i18n/client-provider";
import { PortalContext } from "./portal-context";
import { portalLanguage } from "./portal-language";
import { portalErrorMessage, portalValueText } from "./portal-messages";
import { PortalShell } from "./portal-shell";
import type { PortalSessionInfo } from "./types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ slug: "customer-portal" }),
  usePathname: () => "/portal/customer-portal",
}));
const mockLoginPortal = vi.fn();
vi.mock("./portal-client", () => ({
  getPortalMe: vi.fn(),
  logoutPortal: vi.fn(),
  loginPortal: (...args: unknown[]) => mockLoginPortal(...args),
}));

const session: PortalSessionInfo = {
  user: { email: "a@example.com", name: "Alex", userTypeId: "ut", recordId: "c1" },
  portal: { id: "p", name: "Acme Portal", slug: "customer-portal" },
  userType: {
    id: "ut",
    name: "Client",
    modules: {
      Cases: {
        enabled: true,
        scope: "contact",
        actions: { view: true, edit: false, create: true },
        fields: [],
      },
    } as never,
  },
};

function renderIn(language: "en" | "tr", ui: ReactNode, value: PortalSessionInfo | null) {
  return render(
    <LanguageProvider language={language}>
      <PortalContext.Provider
        value={{
          slug: "customer-portal",
          session: value,
          loading: false,
          refresh: vi.fn(),
          logout: vi.fn(),
        }}
      >
        {ui}
      </PortalContext.Provider>
    </LanguageProvider>,
  );
}

afterEach(() => cleanup());

describe("portal language", () => {
  it("follows the visitor's choice, then the portal, then the browser", () => {
    expect(portalLanguage({ defaultLanguage: "tr" }, "en-US")).toBe("tr");
    expect(portalLanguage({ defaultLanguage: "en" }, "tr-TR")).toBe("en");
    expect(portalLanguage({ defaultLanguage: "en" }, "en-US", "tr")).toBe("tr");
    expect(portalLanguage({}, "tr-TR")).toBe("tr");
    expect(portalLanguage({}, null)).toBe("en");
  });

  it("words known server answers in the portal language", () => {
    const t = (key: string) => key;
    expect(
      portalErrorMessage(new Error("Invalid email or password."), t as never, "x" as never),
    ).toBe("publicPages.portal.errors.invalidCredentials");
    expect(portalErrorMessage("boom", t as never, "fallback" as never)).toBe("fallback");
  });
});

it("names built-in list values in the portal language and keeps changed names", () => {
  expect(portalValueText(undefined, "tr", "Cases", "Priority", "High")).toBe("Yüksek");
  expect(portalValueText(undefined, "en", "Cases", "Priority", "High")).toBe("High");
  const names = { Cases: { Priority: { High: "Urgent" } } };
  expect(portalValueText(names, "tr", "Cases", "Priority", "High")).toBe("Urgent");
  expect(portalValueText(undefined, "tr", "Cases", "Subject", "High")).toBe("High");
});

describe("portal in Turkish", () => {
  it("renders the shell with Turkish navigation and module names", () => {
    renderIn("tr", <PortalShell>child</PortalShell>, session);
    expect(screen.getByText("Ana Sayfa")).toBeDefined();
    expect(screen.getByTestId("portal-nav-Cases").textContent).toBe("Servis Dosyaları");
    expect(screen.getByTestId("portal-logout-button").textContent).toBe("Oturumu Kapat");
    expect(screen.getByText("Portal • Güvenli Müşteri Erişimi")).toBeDefined();
  });

  it("renders the sign-in page and the server error in Turkish", async () => {
    mockLoginPortal.mockRejectedValueOnce(new Error("Invalid email or password."));
    renderIn("tr", <PortalLoginPage />, null);
    expect(screen.getByRole("heading", { name: "Oturum Aç" })).toBeDefined();
    expect(screen.getByText("E-posta Adresi")).toBeDefined();
    fireEvent.change(screen.getByTestId("portal-login-email"), {
      target: { value: "a@example.com" },
    });
    fireEvent.change(screen.getByTestId("portal-login-password"), { target: { value: "x" } });
    fireEvent.click(screen.getByTestId("portal-login-submit"));
    await waitFor(() =>
      expect(screen.getByTestId("portal-login-error").textContent).toBe(
        "Geçersiz e-posta veya parola.",
      ),
    );
  });

  it("stays fully English for an English portal", () => {
    renderIn("en", <PortalShell>child</PortalShell>, session);
    expect(screen.getByText("Home")).toBeDefined();
    expect(screen.getByTestId("portal-nav-Cases").textContent).toBe("Cases");
    expect(screen.getByText("Portal • Secure Client Access")).toBeDefined();
  });
});
