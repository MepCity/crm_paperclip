// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access/permissions";
import { SetupScreen } from "./setup-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

describe("SetupScreen", () => {
  it("renders Setup heading, search box, customize button and category cards", () => {
    render(<SetupScreen orgSlug="demo" />);

    expect(screen.getByRole("heading", { name: "Setup", level: 1 })).toBeDefined();
    expect(screen.getByRole("searchbox", { name: "Search Setup" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Customize Setup" })).toBeDefined();

    const nav = screen.getByRole("navigation", { name: "Settings navigation" });
    expect(nav).toBeDefined();

    // Check primary category headings
    expect(screen.getByRole("heading", { name: "General" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Security Control" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Channels" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Customization" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Automation" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Data Administration" })).toBeDefined();
  });

  it("renders active links to existing settings pages", () => {
    render(<SetupScreen orgSlug="demo" />);

    const personalLink = screen.getByRole("link", { name: "Personal Settings" });
    expect(personalLink.getAttribute("href")).toBe("/crm/demo/settings/personal-settings");

    const companyLink = screen.getByRole("link", { name: "Company Settings" });
    expect(companyLink.getAttribute("href")).toBe("/crm/demo/settings/company-details");

    const emailLink = screen.getByRole("link", { name: "Email" });
    expect(emailLink.getAttribute("href")).toBe("/crm/demo/settings/email-configuration");

    const modulesLink = screen.getByRole("link", { name: "Modules and Fields" });
    expect(modulesLink.getAttribute("href")).toBe("/crm/demo/settings/modules");

    const workflowLink = screen.getByRole("link", { name: "Workflow Rules" });
    expect(workflowLink.getAttribute("href")).toBe("/crm/demo/settings/workflow-rules");
  });

  it("renders passive/disabled items without link roles", () => {
    render(<SetupScreen orgSlug="demo" />);

    expect(screen.getByText("Telephony")).toBeDefined();
    expect(screen.queryByRole("link", { name: "Telephony" })).toBeNull();
  });

  it("filters categories and links by search query", () => {
    render(<SetupScreen orgSlug="demo" />);

    const searchInput = screen.getByRole("searchbox", { name: "Search Setup" });
    fireEvent.change(searchInput, { target: { value: "Personal" } });

    expect(screen.getByRole("link", { name: "Personal Settings" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "General" })).toBeDefined();
    expect(screen.queryByRole("heading", { name: "Channels" })).toBeNull();

    fireEvent.change(searchInput, { target: { value: "non-existent-setting-xyz" } });
    expect(screen.getByText(/No settings found for/)).toBeDefined();

    const clearButton = screen.getByRole("button", { name: "Clear search" });
    fireEvent.click(clearButton);
    expect(screen.getByRole("heading", { name: "Channels" })).toBeDefined();
  });

  it("renders in Turkish with Ayarlar heading and localized items", () => {
    render(
      <LanguageProvider language="tr">
        <SetupScreen orgSlug="demo" />
      </LanguageProvider>,
    );

    expect(screen.getByRole("heading", { name: "Ayarlar", level: 1 })).toBeDefined();
    expect(screen.getByRole("link", { name: "Modüller ve Alanlar" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Genel" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Geliştirici Merkezi" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Kurulumu Özelleştir" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Cadence’ler" })).toBeDefined();
  });

  it("has the settings of partner management only while that app is installed", () => {
    const setup = (closedApps: string[]) =>
      render(
        <PermissionsProvider
          permissions={
            {
              ...{ profile: { kind: "administrator" }, modules: {}, tools: {}, features: {} },
              ...{ admin: { managePartners: true }, closedApps },
            } as unknown as ClientPermissions
          }
        >
          <SetupScreen orgSlug="demo" />
        </PermissionsProvider>,
      );
    setup(["abm"]);
    expect(screen.getByRole("heading", { name: "PRM" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Partner Programs" }).getAttribute("href")).toBe(
      "/crm/demo/settings/partner-programs",
    );
    cleanup();
    setup(["abm", "prm"]);
    expect(screen.queryByRole("heading", { name: "PRM" })).toBeNull();
    expect(screen.queryByText("Partner Programs")).toBeNull();
    expect(screen.getByRole("heading", { name: "General" })).toBeDefined();
  });

  it("does not link pages the viewer may not open, and says why", () => {
    const admin = Object.fromEntries(
      ["userManagement", "emailSettings", "manageAutomation", "manageTemplates"].map((key) => [
        key,
        false,
      ]),
    );
    render(
      <PermissionsProvider
        permissions={
          {
            profile: { kind: "standard" },
            modules: {},
            tools: {},
            features: {},
            admin,
          } as unknown as ClientPermissions
        }
      >
        <SetupScreen orgSlug="demo" />
      </PermissionsProvider>,
    );
    expect(screen.getByRole("link", { name: "Personal Settings" })).toBeDefined();
    for (const name of [
      "Company Settings",
      "Profiles",
      "Templates",
      "Approval Processes",
      "Actions",
      "Cadences",
      "Functions",
      "Schedules",
      "Translations",
    ]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
      expect(screen.getByText(name).title).toBe("Your profile does not allow opening this page.");
    }
  });

  it("focuses the search field on open and uses borderless centred cards with title-aligned links", () => {
    const { container } = render(<SetupScreen orgSlug="demo" />);

    const searchInput = screen.getByRole("searchbox", { name: "Search Setup" });
    expect(document.activeElement).toBe(searchInput);

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("mx-auto");
    expect(root.className).toContain("max-w-(--size-setup-content-max-width)");

    const general = screen.getByRole("region", { name: "General" });
    expect(general.className).toContain("bg-surface");
    expect(general.className).not.toContain("border ");
    expect(general.className).not.toContain("border-border");

    const headingIcon = general.querySelector("h2 svg");
    expect(headingIcon?.getAttribute("class")).toContain("text-text");
    expect(headingIcon?.getAttribute("class")).not.toContain("text-text-muted");

    const list = general.querySelector("ul");
    expect(list?.className).toContain(
      "pl-[calc(var(--size-setup-card-icon)+var(--size-setup-card-icon-gap))]",
    );
    expect(list?.className).toContain("text-[length:var(--size-setup-link-font)]");

    const firstRow = list?.querySelector("li");
    expect(firstRow?.className).toContain("min-h-(--size-setup-link-pitch)");
  });
});
