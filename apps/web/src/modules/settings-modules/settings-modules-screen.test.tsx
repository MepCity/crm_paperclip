// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, ModuleNamesProvider } from "@/i18n/client-provider";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { listedApiName, settingsModuleOf } from "./fields-model";
import { LISTED_MODULES, type ModuleSummary } from "./port";
import { SettingsModulesScreen } from "./settings-modules-screen";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

const modules = LISTED_MODULES.map((label): ModuleSummary => {
  const module = settingsModuleOf(label);
  return {
    apiName: listedApiName(label),
    label,
    lastModifiedAt: label === "Leads" ? "2026-10-14T09:00:00.000Z" : null,
    ...(module ? { editor: { module, revision: "v1:3" } } : {}),
  };
});
const list = <SettingsModulesScreen orgSlug="acme" modules={modules} />;

async function rename(menu: string, item: string) {
  await userEvent.click(screen.getByRole("button", { name: menu }));
  await userEvent.click(await screen.findByRole("menuitem", { name: item }));
}

describe("SettingsModulesScreen", () => {
  it("renders rows in order with disabled writes", () => {
    render(list);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]?.textContent).toContain("Home");
    expect(rows[1]?.textContent).toContain("Workqueue");
    expect(rows[2]?.textContent).toContain("Leads");
    expect(screen.getAllByTestId("status-info-icon")).toHaveLength(2);
    const leads = within(rows[2] as HTMLElement);
    expect(leads.getByTestId("module-icon").className).toContain(
      "size-(--size-settings-module-icon)",
    );
    expect(leads.getByRole("link", { name: "Leads" }).className).toContain("font-semibold");
    const track = leads
      .getByRole("switch", { name: "Leads status" })
      .querySelector("[data-switch-track]");
    expect(track?.hasAttribute("data-selected")).toBe(true);
    expect(screen.getByRole("link", { name: "Modules" }).getAttribute("aria-current")).toBe("page");
    const webTabs = screen.getByRole("link", { name: "Web Tabs" });
    expect(webTabs.getAttribute("href")).toBe("/crm/acme/settings/web-tabs");
    const globalSets = screen.getByRole("link", { name: "Global Sets" });
    expect(globalSets.getAttribute("href")).toBe("/crm/acme/settings/global-sets");
    const deals = screen.getByRole("link", { name: "Deal Management" });
    expect(deals.getAttribute("href")).toBe("/crm/acme/settings/team-selling");
    expect(screen.queryByRole("button", { name: "Create module using assistant" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Leads status" })).toHaveProperty("disabled", true);
  });

  it("lists the stock modules under their translated names, each with its editor", () => {
    render(<LanguageProvider language="tr">{list}</LanguageProvider>);
    expect(screen.getByRole("heading", { name: "Modüller" })).toBeTruthy();
    expect(
      screen.getByText("Kuruluş ve ekip modüllerinizi, alanlarını ve düzenlerini yönetin."),
    ).toBeTruthy();
    for (const [name, module] of [
      ["Satış Siparişleri", "Sales_Orders"],
      ["Satın Alma Siparişleri", "Purchase_Orders"],
      ["Tedarikçiler", "Vendors"],
      ["Fiyat Listeleri", "Price_Books"],
    ])
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(
        `/crm/acme/settings/modules/${module}/fields`,
      );
  });

  it("shows icons per row, avatar only with a date, legend icons", () => {
    render(list);
    const rows = screen.getAllByRole("row").slice(1);
    for (const r of rows) {
      expect(r.querySelectorAll('[data-testid="module-icon"]')).toHaveLength(1);
      const has = (r.querySelectorAll("td")[4]?.textContent ?? "") !== "";
      expect(r.querySelectorAll('[data-testid="modifier-avatar"]').length).toBe(has ? 1 : 0);
    }
    expect(screen.getAllByTestId("modifier-avatar")).toHaveLength(1);
    expect(screen.getByTestId("legend-custom")).toBeDefined();
    expect(screen.getByTestId("legend-team")).toBeDefined();
  });

  it("filters by search and shows empty state", async () => {
    render(list);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search modules" }), "MEETI");
    expect(screen.getAllByRole("row")).toHaveLength(2);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search modules" }), "zzz");
    expect(screen.getByText("No modules found")).toBeDefined();
  });

  it("renames a module and refuses a name another module has", async () => {
    const fetched = vi.fn(async () => Response.json({ revision: "v1:4" }));
    vi.stubGlobal("fetch", fetched);
    render(list);
    await rename("Actions for Meetings", "Rename");
    const dialog = within(screen.getByRole("dialog"));
    const plural = dialog.getByLabelText("Plural name");
    await userEvent.clear(plural);
    await userEvent.type(plural, "calls");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert").textContent).toBe("Another module already has this name.");
    expect(fetched).not.toHaveBeenCalled();
    await userEvent.clear(plural);
    await userEvent.type(plural, " Appointments held ");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/crm/v2.2/settings/modules/Events");
    expect(JSON.parse(String(init.body))).toEqual({
      expectedRevision: "v1:3",
      command: {
        type: "module.patch",
        properties: { singularLabel: "Meeting", pluralLabel: "Appointments held" },
      },
    });
  });

  it("shows the organization's own name in every language and offers the original", async () => {
    render(
      <LanguageProvider language="tr">
        <ModuleNamesProvider names={{ Leads: { singular: "Aday", plural: "Adaylar" } }}>
          {list}
        </ModuleNamesProvider>
      </LanguageProvider>,
    );
    expect(screen.getByRole("link", { name: "Adaylar" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Kişiler" })).toBeTruthy();
    await rename("Kişiler için işlemler", "Yeniden adlandır");
    expect(screen.queryByRole("button", { name: "Özgün adı kullan" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "İptal" }));
    await rename("Adaylar için işlemler", "Yeniden adlandır");
    expect(screen.getByRole("button", { name: "Özgün adı kullan" })).toBeTruthy();
  });

  it("opens the new module page for each kind of module the person may create", async () => {
    const open = async (admin: { moduleCustomization: boolean; createTeamModule: boolean }) => {
      const permissions = { admin, modules: {}, profile: { kind: "standard" } };
      render(
        <PermissionsProvider permissions={permissions as unknown as ClientPermissions}>
          {list}
        </PermissionsProvider>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Create New Module" }));
      return within(screen.getByRole("dialog"));
    };
    let dialog = await open({ moduleCustomization: true, createTeamModule: true });
    expect(dialog.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
    for (const [name, type] of [
      [/Organization Modules/, "custom"],
      [/Team Modules/, "team"],
    ] as const) {
      await userEvent.click(dialog.getByRole("radio", { name }));
      await userEvent.click(dialog.getByRole("button", { name: "Next" }));
      expect(push).toHaveBeenLastCalledWith(`/crm/acme/settings/modules/create?moduleType=${type}`);
    }
    cleanup();
    dialog = await open({ moduleCustomization: true, createTeamModule: false });
    expect(dialog.queryByRole("radio", { name: /Team Modules/ })).toBeNull();
  });

  it("offers status, order and delete for made modules only", () => {
    const made: ModuleSummary = {
      apiName: "CustomModule1",
      label: "Buildings",
      lastModifiedAt: null,
      made: { hidden: true, profiles: ["Standard"] },
      editor: { module: "CustomModule1", revision: "v1:1" },
    };
    render(<SettingsModulesScreen orgSlug="acme" modules={[...modules, made]} />);
    const status = screen.getByRole("switch", { name: "Show Buildings in the menu" });
    expect(status.getAttribute("aria-checked")).toBe("false");
    expect(status).toHaveProperty("disabled", false);
    expect(screen.getAllByRole("button", { name: /^Delete / })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Buildings" }).getAttribute("href")).toBe(
      "/crm/acme/settings/modules/CustomModule1/fields",
    );
  });
});
