import type { DealTeamSettings } from "@crm/core/records/deal-team";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { saveTeamSelling, switchTeamSelling } from "./actions";
import { PreferredTeam } from "./preferred-team";
import { TeamSellingScreen } from "./team-selling-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({
  saveTeamSelling: vi.fn(async () => ({ status: "success" })),
  switchTeamSelling: vi.fn(async () => ({ status: "success" })),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const layouts = [{ id: "l1", name: "Standard" }];
const settings: DealTeamSettings = {
  layoutIds: ["l1"],
  roles: [
    { id: "a", name: "Engineer", active: true, revenue: 20, overlay: 0 },
    { id: "b", name: "Lead", active: true, revenue: 0, overlay: 0 },
  ],
  ...{ preferred: false, splits: { revenue: false, overlay: false }, active: true, revision: 4 },
  ...{ updatedBy: "u", updatedAt: "2026-12-24T00:00:00Z" },
};
const show = (stored: DealTeamSettings | null) =>
  render(<TeamSellingScreen orgSlug="acme" settings={stored} layouts={layouts} />);
const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("starts from an empty page and saves the first setup", async () => {
  const user = userEvent.setup();
  show(null);
  const intro = screen.getByRole("region", { name: "Team Selling & Deal Splits" });
  expect(within(intro).getByRole("heading", { name: "Team Selling" })).toBeTruthy();
  expect(intro.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  await user.click(button("Get Started"));
  await user.click(button("Add Role"));
  await user.type(screen.getByLabelText("Name of role 4"), "Legal");
  await user.click(screen.getByLabelText(/Revenue split/));
  const percent = screen.getByLabelText("Revenue Split of Legal");
  await user.clear(percent);
  await user.type(percent, "12.5");
  await user.click(button("Save"));
  await waitFor(() => expect(saveTeamSelling).toHaveBeenCalledTimes(1));
  const [slug, input, revision] = vi.mocked(saveTeamSelling).mock.calls[0] ?? [];
  expect([slug, revision]).toEqual(["acme", 0]);
  expect(input?.layoutIds).toEqual(["l1"]);
  expect(input?.splits).toEqual({ revenue: true, overlay: false });
  expect(input?.roles).toHaveLength(4);
  expect(input?.roles[3]).toEqual({ name: "Legal", active: true, revenue: 12.5, overlay: 0 });
});

it("renames, orders and deactivates saved roles, which cannot be deleted", async () => {
  const user = userEvent.setup();
  show(settings);
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  await user.type(screen.getByLabelText("Name of role 1"), " II");
  await user.click(button("Move Engineer II down"));
  await user.click(screen.getByLabelText("Lead can be chosen"));
  vi.mocked(saveTeamSelling).mockResolvedValueOnce({
    status: "error",
    message: "Check the highlighted fields.",
    fieldErrors: { "roles.1.name": ["Another role already has this name."] },
  });
  await user.click(button("Save"));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Another role already has this name.",
  );
  const [, input, revision] = vi.mocked(saveTeamSelling).mock.calls[0] ?? [];
  expect(revision).toBe(4);
  expect(input?.roles.map(({ id, name, active }) => [id, name, active])).toEqual([
    ["b", "Lead", false],
    ["a", "Engineer II", true],
  ]);
  // What was entered is still there after a refusal.
  expect((screen.getByLabelText("Name of role 2") as HTMLInputElement).value).toBe("Engineer II");
});

it("says that switching off keeps everything", async () => {
  const user = userEvent.setup();
  const { rerender } = show(settings);
  await user.click(button("Switch Off"));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("Nothing is deleted");
  await user.click(within(dialog).getByRole("button", { name: "Switch Off" }));
  expect(switchTeamSelling).toHaveBeenCalledWith("acme", false);
  rerender(
    <TeamSellingScreen
      orgSlug="acme"
      settings={{ ...settings, active: false }}
      layouts={layouts}
    />,
  );
  await user.click(button("Switch On"));
  expect(switchTeamSelling).toHaveBeenLastCalledWith("acme", true);
});

it("saves the preferred team of a person", async () => {
  const user = userEvent.setup();
  const save = vi.fn(async () => ({ status: "success" as const }));
  render(
    <PreferredTeam
      members={[{ user: "bob", role: "a", access: "read" }]}
      roles={settings.roles}
      people={[
        { id: "bob", name: "Bob" },
        { id: "cem", name: "Cem" },
      ]}
      save={save}
    />,
  );
  await user.selectOptions(screen.getByLabelText("Access of member 1"), "read_write");
  await user.click(button("Save"));
  expect(save).toHaveBeenCalledWith([{ user: "bob", role: "a", access: "read_write" }]);
});
