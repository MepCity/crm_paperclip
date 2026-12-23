import { build, field, row } from "@crm/core/canvas/build";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { createCanvas, loadCanvas, saveCanvas } from "../actions";
import { OpenDesign } from "../open-editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../actions", () => ({
  createCanvas: vi.fn(),
  saveCanvas: vi.fn(),
  loadCanvas: vi.fn(),
  fitCanvas: vi.fn(),
  loadCanvasVersion: vi.fn(),
  loadCanvasVersions: vi.fn(),
}));
const ctx = {
  orgId: "editor-org",
  orgSlug: "editor-org",
  orgName: "Editor",
  userId: "editor-user",
  role: "admin" as const,
};
// p1 row [p2 Email, p3 Phone], p4 Company
const definition = build({ gap: 8, maxWidth: null }, [
  row([field("Email"), field("Phone")]),
  field("Company"),
]);
const design = {
  id: "d1",
  kind: "detail" as const,
  module: "Leads",
  layoutId: "Leads:layout:default",
  listStyle: null,
  name: "My page",
  readyKey: null,
  enabled: true,
  revision: 3,
  createdBy: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedBy: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  profileIds: [],
  parts: 4,
  rules: 0,
  orphaned: false,
  definition,
};
async function open() {
  const service = createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [],
  });
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <OpenDesign orgSlug={ctx.orgSlug} design={design} people={{ u2: "Ada" }} />
    </ApiProvider>,
  );
  const sheet = await screen.findByRole("application", { name: "Design sheet" });
  sheet.focus();
  return sheet;
}
const order = (sheet: HTMLElement) =>
  [...sheet.querySelectorAll(".canvas-field")].map((part) => part.getAttribute("data-part"));
const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("is worked by keyboard: choose, move, remove, undo and save", async () => {
  const user = userEvent.setup();
  const sheet = await open();
  expect(saveButton().disabled).toBe(true);
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(screen.getByRole("heading", { name: "Email" })).toBeTruthy();
  await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
  expect(order(sheet)).toEqual(["p3", "p2", "p4"]);
  await user.keyboard("{Delete}");
  expect(order(sheet)).toEqual(["p3", "p4"]);
  await user.keyboard("{Control>}z{/Control}");
  expect(order(sheet)).toEqual(["p3", "p2", "p4"]);

  vi.mocked(saveCanvas).mockResolvedValue({
    ok: true,
    value: { ...design, revision: 4 },
  });
  await user.keyboard("{Control>}s{/Control}");
  await waitFor(() => expect(saveButton().disabled).toBe(true));
  expect(saveCanvas).toHaveBeenCalledWith("editor-org", "d1", 3, {
    definition: expect.objectContaining({
      nodes: expect.objectContaining({ p1: expect.objectContaining({ children: ["p3", "p2"] }) }),
    }),
  });
});

it("adds a field without a pointer", async () => {
  const user = userEvent.setup();
  const sheet = await open();
  await user.keyboard("{ArrowDown}");
  const item = screen.getByRole("button", { name: /^Mobile/ });
  item.focus();
  await user.keyboard("{Enter}");
  expect(sheet.querySelectorAll(".canvas-field")).toHaveLength(4);
  expect(screen.getByRole("heading", { name: "Mobile" })).toBeTruthy();
});

it("loses nothing when somebody else saved first", async () => {
  const user = userEvent.setup();
  const sheet = await open();
  await user.keyboard("{ArrowDown}{ArrowDown}{Delete}");
  vi.mocked(saveCanvas).mockResolvedValue({
    ok: false,
    message: "stale",
    stale: { revision: 7, savedBy: "u2", savedAt: "2026-01-02T10:00:00.000Z" },
  });
  await user.click(saveButton());
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText(/^Ada saved it/)).toBeTruthy();

  const theirs = build({ gap: 8, maxWidth: null }, [field("Website")]);
  vi.mocked(loadCanvas).mockResolvedValue({
    ok: true,
    value: { ...design, revision: 7, definition: theirs },
  });
  await user.click(within(dialog).getByRole("button", { name: "Open theirs" }));
  await waitFor(() => expect(sheet.querySelectorAll(".canvas-field")).toHaveLength(1));
  // Undo brings the own work back, now on top of theirs.
  sheet.focus();
  await user.keyboard("{Control>}z{/Control}");
  expect(order(sheet)).toEqual(["p3", "p4"]);
  await user.click(saveButton());
  expect(saveCanvas).toHaveBeenLastCalledWith("editor-org", "d1", 7, expect.anything());
});

it("keeps the own work as a copy on request", async () => {
  const user = userEvent.setup();
  await open();
  await user.keyboard("{ArrowDown}{Delete}");
  vi.mocked(saveCanvas).mockResolvedValue({
    ok: false,
    message: "stale",
    stale: { revision: 7, savedBy: null, savedAt: "2026-01-02T10:00:00.000Z" },
  });
  await user.click(saveButton());
  vi.mocked(createCanvas).mockResolvedValue({
    ok: true,
    value: { ...design, id: "d2", name: "My page (mine)", revision: 1 },
  });
  await user.click(await screen.findByRole("button", { name: "Save as a copy" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(createCanvas).toHaveBeenCalledWith(
    "editor-org",
    expect.objectContaining({ name: "My page (mine)", from: "d1" }),
  );
});
