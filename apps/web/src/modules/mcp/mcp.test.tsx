import { MCP_SERVERS } from "@crm/core/mcp/catalogue";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isNavLinkAllowed, shellNav } from "@/components/shell/nav";
import { catalog, english } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { saveAudience, withdraw } from "./actions";
import { ConnectedClients } from "./connected-clients";
import { answerClient } from "./consent-actions";
import { ConsentForm } from "./consent-form";
import { McpScreen } from "./mcp-screen";
import { linkParts, type McpPageData } from "./model";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  saveAudience: vi.fn(async () => ({ status: "success" })),
  withdraw: vi.fn(async () => ({ status: "success" })),
}));
vi.mock("./consent-actions", () => ({ answerClient: vi.fn() }));

const url = "https://crm.example/mcp/acme/crm-data-insights";
/** One server that can be used and three that cannot yet, whatever the catalogue has by now. */
const data = (changes: Partial<McpPageData> = {}): McpPageData => ({
  orgSlug: "acme",
  choices: null,
  servers: MCP_SERVERS.map(({ name, key, tags }) => ({
    ...{ id: name, name, key, tags, allowed: key === "insights", audience: null },
    url: key === "insights" ? url : null,
    tools: key === "insights" ? [{ name: "getModules", access: "read" as const }] : [],
  })),
  ...changes,
});
const choices = { user: [{ id: "u1", name: "Ada" }], group: [], role: [], profile: [] };
const details = () => screen.findByRole("dialog", { name: "crm-data-insights" });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("the page of the MCP servers", () => {
  it("shows the four servers and offers only what exists", () => {
    render(<McpScreen {...data()} />);
    const cards = MCP_SERVERS.map(({ key }) =>
      within(screen.getByRole("listitem", { name: english.mcp.servers[key].name })),
    );
    MCP_SERVERS.forEach((server, index) => {
      const card = cards[index];
      expect(card?.getByText(server.name)).toBeTruthy();
      expect(card?.getAllByRole("listitem")).toHaveLength(server.tags.length);
      // Nothing that does nothing: no button at all until the server has tools.
      expect(card?.queryAllByRole("button").length ?? 0).toBe(server.key === "insights" ? 3 : 0);
    });
    expect(screen.getAllByText("Not available yet")).toHaveLength(3);
  });

  it("opens the details from the menu, with address, tools and steps for each client", async () => {
    const user = userEvent.setup();
    render(<McpScreen {...data()} />);
    await user.click(screen.getByRole("button", { name: "Install: crm-data-insights" }));
    const { menu, clients } = english.mcp;
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      menu.workbench,
      menu.editor,
      menu.others,
    ]);
    await user.click(screen.getByRole("menuitem", { name: menu.others }));
    const panel = within(await details());
    expect(panel.getByText(url)).toBeTruthy();
    expect(panel.getByText("getModules")).toBeTruthy();
    expect(panel.getByText(clients.desktop.steps.one.note)).toBeTruthy();
    await user.click(panel.getByRole("tab", { name: clients.editor.name }));
    expect(panel.getByText(/"mcpServers"/).textContent).toContain(url);
    expect(panel.queryByRole("region", { name: "Who can access" })).toBeNull();
    await user.click(panel.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("copies the address and says when the browser does not allow it", async () => {
    const user = userEvent.setup();
    render(<McpScreen {...data()} />);
    const copy = screen.getByRole("button", { name: "Copy address" });
    await user.click(copy);
    expect(await screen.findByText("Copied")).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe(url);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("no"));
    await user.click(copy);
    expect(await screen.findByText(/Could not copy/)).toBeTruthy();
  });

  it("lets a manager choose who may use a server, but not nobody by mistake", async () => {
    const user = userEvent.setup();
    render(<McpScreen {...data({ choices })} />);
    await user.click(screen.getByRole("button", { name: "View Details: crm-data-insights" }));
    const access = within(within(await details()).getByRole("region", { name: "Who can access" }));
    await user.click(access.getByRole("radio", { name: "Only those chosen" }));
    await user.click(access.getByRole("button", { name: "Save" }));
    expect(access.getByText(/Choose at least one/)).toBeTruthy();
    expect(saveAudience).not.toHaveBeenCalled();
    await user.click(access.getByRole("radio", { name: "Everyone with the MCP right" }));
    await user.click(access.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saveAudience).toHaveBeenCalledWith("acme", "crm-data-insights", null),
    );
    expect(await access.findByText("The access list was saved.")).toBeTruthy();
  });

  it("speaks Turkish with the names of the reference", () => {
    render(
      <LanguageProvider language="tr">
        <McpScreen {...data()} />
      </LanguageProvider>,
    );
    for (const name of [
      "Veri İçgörüleri",
      "Veri İşlemleri",
      "Modül Özelleştirmesi",
      "İş Akışı ve Proses Otomasyonu",
    ])
      expect(screen.getByRole("listitem", { name })).toBeTruthy();
    expect(screen.getByText("Müşteri Adayı Yakalama/Dönüştürme")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Yükle: crm-data-insights" })).toBeTruthy();
  });

  it("fills the install links so that nothing breaks out of them", () => {
    const parts = linkParts({ name: "crm-data-insights", url: `${url}?a=1&b=ö` });
    expect(JSON.parse(decodeURIComponent(parts.config))).toEqual({
      ...{ name: "crm-data-insights", type: "http", url: `${url}?a=1&b=ö` },
    });
    const bytes = Uint8Array.from(atob(decodeURIComponent(parts.encoded)), (c) => c.charCodeAt(0));
    expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual({ url: `${url}?a=1&b=ö` });
    for (const language of ["en", "tr"] as const) {
      const { editor, workbench } = (catalog(language).messages as typeof english).mcp.clients;
      expect(editor.link).toContain("{encoded}");
      expect(workbench.link).toContain("{config}");
    }
  });
});

describe("the menu", () => {
  const link = shellNav.links.find(({ id }) => id === "mcp");
  const permissions = (kind: string, getData: boolean, manageMcpServers = false) =>
    ({
      profile: { kind },
      admin: { manageMcpServers },
      features: { mcp: { getData, executeActions: false } },
    }) as unknown as Parameters<typeof isNavLinkAllowed>[1];

  it("has the page for those who use or manage the servers", () => {
    if (!link) throw new Error("no link");
    expect(link.href("acme")).toBe("/crm/acme/tab/mcp");
    expect(isNavLinkAllowed(link, permissions("administrator", false))).toBe(true);
    expect(isNavLinkAllowed(link, permissions("custom", true))).toBe(true);
    expect(isNavLinkAllowed(link, permissions("custom", false, true))).toBe(true);
    expect(isNavLinkAllowed(link, permissions("custom", false))).toBe(false);
  });
});

describe("the connected clients", () => {
  const connection = {
    ...{ id: "g1", clientName: "My tool", server: "crm-data-insights", canExecute: false },
    ...{ connectedAt: "2026-12-24T10:00:00.000Z", lastUsedAt: null },
  };
  it("are withdrawn after a question", async () => {
    const user = userEvent.setup();
    render(<ConnectedClients orgSlug="acme" connections={[connection]} />);
    expect(screen.getByText("Not used")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Withdraw the access of My tool" }));
    expect(withdraw).not.toHaveBeenCalled();
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Withdraw" }),
    );
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith("acme", "g1"));
  });

  it("cannot be pressed in the server's page, where the press would be lost", () => {
    const page = document.createElement("div");
    page.innerHTML = renderToString(<ConnectedClients orgSlug="acme" connections={[connection]} />);
    expect(page.querySelector("button")?.disabled).toBe(true);
    render(<ConnectedClients orgSlug="acme" connections={[connection]} />);
    expect(screen.getByRole("button", { name: /My tool/ })).toHaveProperty("disabled", false);
  });
});

describe("the consent", () => {
  it("shows why an answer could not be given and goes nowhere", async () => {
    const user = userEvent.setup();
    vi.mocked(answerClient).mockResolvedValue({ problem: "No right." });
    render(<ConsentForm query={{ client_id: "c" }} />);
    await user.click(screen.getByRole("button", { name: "Allow" }));
    expect(await screen.findByText("No right.")).toBeTruthy();
    expect(answerClient).toHaveBeenCalledWith({ client_id: "c" }, true);
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(answerClient).toHaveBeenLastCalledWith({ client_id: "c" }, false);
  });
});
