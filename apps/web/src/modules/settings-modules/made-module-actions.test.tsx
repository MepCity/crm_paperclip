// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { MadeModuleActions, MadeModuleStatus } from "./made-module-actions";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

const PATH = "/crm/v2.2/settings/modules";
const empty = {
  records: 0,
  deletedRecords: 0,
  notes: 0,
  attachments: 0,
  activities: 0,
  views: 0,
  blueprints: 0,
  workflowRules: 0,
  savedActions: 0,
  connectedWorkflows: 0,
  assignmentRules: 0,
  approvalProcesses: 0,
  wizards: 0,
  reports: 0,
  dashboardComponents: 0,
  pointers: [],
  teamPointers: false,
};
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const server = (reply: (path: string, init?: RequestInit) => Response) => {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => reply(path, init));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};
const actions = (
  <MadeModuleActions
    orgSlug="acme"
    module="CustomModule2"
    name="Projects"
    order={["CustomModule1", "CustomModule2"]}
  />
);

describe("made module actions", () => {
  it("moves a module past its neighbour, but not over the end", async () => {
    const fetch = server(() => answer({ modules: [] }));
    render(actions);
    expect(screen.getByRole("button", { name: "Move Projects down" })).toHaveProperty(
      "disabled",
      true,
    );
    await userEvent.click(screen.getByRole("button", { name: "Move Projects up" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      modules: [{ api_name: "CustomModule2" }, { api_name: "CustomModule1" }],
    });
  });

  it("switches a module off and shows a refusal", async () => {
    const fetch = server(() => answer({ message: "Not now" }, 409));
    render(<MadeModuleStatus orgSlug="acme" module="CustomModule1" name="Sites" hidden={false} />);
    const status = screen.getByRole("switch", { name: "Show Sites in the menu" });
    expect(status.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(status);
    expect((await screen.findByRole("alert")).textContent).toBe("Not now");
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      modules: [{ api_name: "CustomModule1", visible: false }],
    });
  });

  it("names what goes with the module and deletes only after it is confirmed", async () => {
    const fetch = server((_path, init) =>
      init?.method === "DELETE"
        ? answer({ modules: [{ api_name: "CustomModule2" }] })
        : answer({ deletion: { ...empty, records: 3, notes: 1 } }),
    );
    render(actions);
    await userEvent.click(screen.getByRole("button", { name: "Delete Projects" }));
    expect(await screen.findByText("3 records")).toBeDefined();
    expect(screen.getByText("1 note")).toBeDefined();
    expect(screen.queryByText(/report/)).toBeNull();
    const confirm = screen.getByRole("button", { name: "Delete Permanently" });
    expect(confirm).toHaveProperty("disabled", true);
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetch).toHaveBeenLastCalledWith(
      `${PATH}/CustomModule2`,
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("lists the fields that stand in the way, in Turkish too", async () => {
    server(() =>
      answer({ deletion: { ...empty, pointers: [{ module: "Contacts", label: "Ana Proje" }] } }),
    );
    render(<LanguageProvider language="tr">{actions}</LanguageProvider>);
    await userEvent.click(screen.getByRole("button", { name: "Projects modülünü sil" }));
    expect((await screen.findByRole("listitem")).textContent).toMatch(/: Ana Proje$/);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Kalıcı Olarak Sil" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("stops at the field of a team module without naming it", async () => {
    server(() => answer({ deletion: { ...empty, teamPointers: true } }));
    render(actions);
    await userEvent.click(screen.getByRole("button", { name: "Delete Projects" }));
    expect((await screen.findByRole("listitem")).textContent).toMatch(/^A team module/);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
