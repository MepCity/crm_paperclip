import type { TerritoryChoice } from "@crm/core/records/territories";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { AssignTerritoriesDialog } from "./assign-territories-dialog";
import { TerritoryCard } from "./territory-card";
import { TerritoryMenu, territoryIds } from "./territory-menu";

const rows: TerritoryChoice[] = [
  { id: "world", name: "World", depth: 0, assignable: false },
  { id: "north", name: "North", depth: 1, assignable: true },
  { id: "city", name: "City", depth: 2, assignable: true },
  { id: "south", name: "South", depth: 1, assignable: false },
];
const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const fetched = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.stubGlobal("fetch", (url: string | URL, init?: RequestInit) => fetched(String(url), init));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const sent = () =>
  fetched.mock.calls.flatMap(([, init]) =>
    init?.method === "POST" ? [JSON.parse(String(init.body))] : [],
  );
const show = (node: React.ReactNode) => render(<ApiProvider orgSlug="acme">{node}</ApiProvider>);
const record = (fields: Record<string, never[]>) => ({ id: "1", fields });

describe("territories of records", () => {
  it("takes a territory with everything below it", () => {
    expect(territoryIds(rows, "north")).toEqual(["north", "city"]);
    expect(territoryIds(rows, "world")).toHaveLength(4);
    expect(territoryIds(rows, "south")).toEqual(["south"]);
  });

  it("asks nothing for a record without the field", () => {
    show(<TerritoryCard module="Accounts" record={record({})} />);
    expect(fetched).not.toHaveBeenCalled();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("shows how a record got its territories and changes only those set by hand", async () => {
    fetched.mockImplementation(async (_url, init) =>
      init?.method === "POST"
        ? answer({ ids: ["1"] })
        : answer({
            Territories: {
              assigned: [
                { id: "south", name: "South", assigned: "automatically", removable: false },
                { id: "north", name: "North", assigned: "manually", removable: true },
              ],
              choices: [{ id: "city", name: "City", depth: 2 }],
              limit: 10,
            },
          }),
    );
    show(<TerritoryCard module="Accounts" record={record({ Territories: [] })} />);
    expect(await screen.findByText("Assigned by a rule")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove from South" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Remove from North" }));
    await userEvent.selectOptions(screen.getByRole("combobox"), "city");
    await userEvent.click(screen.getByRole("button", { name: "Assign" }));
    await waitFor(() =>
      expect(sent()).toEqual([
        { ids: ["1"], remove: ["north"] },
        { ids: ["1"], add: ["city"] },
      ]),
    );
  });

  it("gives selected records only territories the person may give, and says why not", async () => {
    const done = vi.fn();
    fetched.mockImplementation(async (_url, init) =>
      init?.method === "POST"
        ? answer({ code: "permission_denied", message: "Not allowed.", status: "error" }, 403)
        : answer({ territories: rows }),
    );
    show(
      <AssignTerritoriesDialog
        module="Accounts"
        recordIds={["1", "2"]}
        onClose={vi.fn()}
        onDone={done}
      />,
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(await within(dialog).findByRole("checkbox", { name: "North" }));
    expect(within(dialog).queryByRole("checkbox", { name: "South" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
    expect(sent()).toEqual([{ ids: ["1", "2"], add: ["north"] }]);
  });

  it("narrows a list to a branch and back", async () => {
    fetched.mockImplementation(async () => answer({ territories: rows }));
    const change = vi.fn();
    show(<TerritoryMenu module="Accounts" chosen={null} onChange={change} />);
    await userEvent.selectOptions(await screen.findByRole("combobox"), "north");
    expect(change).toHaveBeenLastCalledWith(["north", "city"]);
    await userEvent.selectOptions(screen.getByRole("combobox"), "");
    expect(change).toHaveBeenLastCalledWith(null);
  });
});
