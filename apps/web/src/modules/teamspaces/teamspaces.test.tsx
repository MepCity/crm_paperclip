import type { Teamspace, TeamspaceMenu } from "@crm/core/teamspaces/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Navigation } from "@/components/shell/navigation";
import { render } from "@/test/render";
import { chooseTeamspace, updateTeamspace } from "./actions";
import { TeamspacesProvider } from "./context";
import { TeamspaceEditor } from "./teamspace-editor";

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({
  usePathname: () => "/crm/acme",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./actions", () => ({
  chooseTeamspace: vi.fn(async () => ({ status: "success" })),
  createTeamspace: vi.fn(async () => ({ status: "success" })),
  updateTeamspace: vi.fn(async () => ({ status: "success" })),
}));

const ready: TeamspaceMenu = {
  ...{ id: "default", name: "", icon: "", items: null, known: [], canEdit: false },
};
const field: TeamspaceMenu = {
  ...{ id: "field", name: "Field team", icon: "", known: [], canEdit: false },
  items: [{ kind: "folder", id: "f", name: "People", links: ["contacts"] }],
};
const menu = (spaces: TeamspaceMenu[], current = "default") =>
  render(
    <TeamspacesProvider value={{ spaces, current }}>
      <Navigation orgSlug="acme" />
    </TeamspacesProvider>,
  );

describe("teamspaces in the menu", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("names the teamspace even while there is only one", () => {
    menu([ready]);
    expect(screen.getByRole("button", { name: "Teamspace: CRM Teamspace" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sales" })).toBeTruthy();
  });

  it("shows the open teamspace and changes to another", async () => {
    menu([ready, field], "field");
    expect(screen.getByRole("button", { name: "People" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Contacts" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Leads" })).toBeNull();
    // The pinned pages belong to no teamspace.
    expect(screen.getByRole("link", { name: "Reports" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Teamspace: Field team" }));
    const list = within(screen.getByRole("dialog", { name: "Choose a teamspace" }));
    await userEvent.click(list.getByRole("button", { name: "CRM Teamspace" }));
    await waitFor(() => expect(chooseTeamspace).toHaveBeenCalledWith("acme", "default"));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("keeps modules the editor cannot see, and asks for the people", async () => {
    const space: Teamspace = {
      ...{ id: "x", name: "Field team", description: "", icon: "", known: [] },
      ...{ adminUserId: "u1", everyone: true, subjects: [], revision: 3 },
      items: [
        { kind: "link", id: "Secret" },
        { kind: "link", id: "deals" },
      ],
    };
    const choices = { user: [{ id: "u1", name: "Ada" }], group: [], role: [], profile: [] };
    render(<TeamspaceEditor orgSlug="acme" space={space} userId="u1" choices={choices} />);
    const modules = within(screen.getByRole("region", { name: "Modules" }));
    expect(modules.getByText(/cannot open/)).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Selected Users" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toBe("Choose who can use the teamspace.");
    await userEvent.click(screen.getByRole("radio", { name: "All Users" }));
    await userEvent.click(modules.getByRole("button", { name: "Remove Deals" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(updateTeamspace).toHaveBeenCalledWith(
      "acme",
      { id: "x", revision: 3 },
      expect.objectContaining({ items: [{ kind: "link", id: "Secret" }], everyone: true }),
    );
  });
});
