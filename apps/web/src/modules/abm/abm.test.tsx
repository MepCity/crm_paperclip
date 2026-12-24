import type { AbmOverview, AbmSettings } from "@crm/core/records/abm";
import type { AbmRights } from "@crm/core/records/abm-service";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { AbmOverviewScreen } from "./overview-screen";

const { router, saveAbmSegment } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  saveAbmSegment: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => ({
  saveAbmSegment,
  deleteAbmSegment: vi.fn(),
  recalculateAbm: vi.fn(),
}));
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

const all: AbmRights = { view: true, create: true, edit: true, delete: true, manage: true };
const reader: AbmRights = {
  ...{ view: true, create: false, edit: false },
  ...{ delete: false, manage: false },
};
const settings = {
  ...{ active: true, revision: 1, rfm: null, engagement: null },
  firmographics: { labels: [{ id: "a", name: "Large" }] },
  run: { finishedAt: "2026-06-15T09:00:00Z", done: 3, total: 3 },
} as unknown as AbmSettings;
const hidden = { revenue: null, pipeline: null, won: null, lost: null, open: null };
const overview: AbmOverview = {
  settings,
  figures: { accounts: 3, ...hidden },
  labels: { rfm: [], firmographics: [{ id: "a", name: "Large", count: 2 }], engagement: [] },
  segments: [
    {
      ...{ id: "s", name: "Focus", description: "", revision: 4 },
      labels: { rfm: [], firmographics: ["a"], engagement: [] },
      ...{ createdBy: "u", createdAt: "", updatedBy: "u", updatedAt: "" },
      figures: { accounts: 2, revenue: 100, pipeline: 0, won: 1, lost: 3, open: 0 },
    },
  ],
};
const show = (rights: AbmRights, data = overview) =>
  render(<AbmOverviewScreen orgSlug="acme" overview={data} rights={rights} />);

it("offers the setup only to who may do it", async () => {
  const nothing = { ...overview, settings: null, segments: [] };
  show(reader, nothing);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText(/not set up yet/)).toBeTruthy();
  cleanup();
  show(all, nothing);
  await userEvent.click(screen.getByRole("button", { name: "Set Up" }));
  expect(router.push).toHaveBeenCalledWith("/crm/acme/abm/setup");
});

it("says which numbers are hidden, and shows a reader no way to change anything", () => {
  show(reader);
  // Revenue, pipeline and won rate of all accounts; those of the segment are open.
  expect(screen.getAllByRole("img", { name: "You may not see this number" })).toHaveLength(3);
  const row = screen.getByRole("row", { name: /Focus/ });
  expect(within(row).getByText("25%")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

it("keeps what was typed when a segment is refused, and saves the change of an existing one", async () => {
  const user = userEvent.setup();
  show(all);
  await user.click(screen.getByRole("button", { name: "Edit: Focus" }));
  const dialog = screen.getByRole("dialog", { name: "Edit Segment" });
  expect(within(dialog).getByText("(2)")).toBeTruthy();
  const name = within(dialog).getByLabelText("Name");
  await user.clear(name);
  await user.type(name, "Key accounts");
  saveAbmSegment.mockResolvedValueOnce({
    status: "error",
    message: "",
    fieldErrors: { name: ["Another segment already has this name."] },
  });
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(within(dialog).getByRole("alert").textContent).toContain("already has this name");
  expect((name as HTMLInputElement).value).toBe("Key accounts");
  saveAbmSegment.mockResolvedValueOnce({ status: "success" });
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(saveAbmSegment).toHaveBeenLastCalledWith(
    "acme",
    {
      ...{ name: "Key accounts", description: "" },
      labels: { rfm: [], firmographics: ["a"], engagement: [] },
    },
    { id: "s", revision: 4 },
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});
