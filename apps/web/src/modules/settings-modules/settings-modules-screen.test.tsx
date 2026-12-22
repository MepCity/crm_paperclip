// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, ModuleNamesProvider } from "@/i18n/client-provider";
import { listedApiName, settingsModuleOf } from "./fields-model";
import { LISTED_MODULES, type ModuleSummary } from "./port";
import { SettingsModulesScreen } from "./settings-modules-screen";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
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

describe("SettingsModulesScreen", () => {
  it("renders rows in order with disabled writes", () => {
    render(list);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]?.textContent).toContain("Home");
    expect(rows[1]?.textContent).toContain("Workqueue");
    expect(rows[2]?.textContent).toContain("Leads");
    expect(screen.getAllByTestId("status-info-icon")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "Modules" }).getAttribute("aria-selected")).toBe("true");
    const webTabs = screen.getByRole("tab", { name: "Web Tabs" });
    expect(webTabs).toHaveProperty("disabled", true);
    expect(webTabs.title).toBe("This page is not available in this CRM yet.");
    const create = screen.getByRole("button", { name: "Create New Module" });
    expect(create).toHaveProperty("disabled", true);
    expect(create.title).toBe("Creating modules is not available in this CRM yet.");
    expect(screen.queryByRole("button", { name: "Create module using assistant" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Leads status" })).toHaveProperty("disabled", true);
  });

  it("lists the stock modules under their translated names, each with its editor", () => {
    render(<LanguageProvider language="tr">{list}</LanguageProvider>);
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
    await userEvent.click(screen.getByRole("button", { name: "Rename Meetings" }));
    const dialog = within(screen.getByRole("dialog"));
    const plural = dialog.getByLabelText("Plural name");
    await userEvent.clear(plural);
    await userEvent.type(plural, "calls");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    expect(dialog.getByRole("alert").textContent).toBe("Another module already has this name.");
    expect(fetched).not.toHaveBeenCalled();
    await userEvent.clear(plural);
    await userEvent.type(plural, " Visits ");
    await userEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/crm/v2.2/settings/modules/Events");
    expect(JSON.parse(String(init.body))).toEqual({
      expectedRevision: "v1:3",
      command: {
        type: "module.patch",
        properties: { singularLabel: "Meeting", pluralLabel: "Visits" },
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
    await userEvent.click(screen.getByRole("button", { name: "Kişiler adını değiştir" }));
    expect(screen.queryByRole("button", { name: "Özgün adı kullan" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "İptal" }));
    await userEvent.click(screen.getByRole("button", { name: "Adaylar adını değiştir" }));
    expect(screen.getByRole("button", { name: "Özgün adı kullan" })).toBeTruthy();
  });
});
