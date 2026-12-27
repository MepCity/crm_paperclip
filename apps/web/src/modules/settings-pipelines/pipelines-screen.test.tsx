import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { PipelinesScreen } from "./pipelines-screen";
import type { PipelineActions, PipelineRow, PipelineSettings } from "./port";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const stages: PipelineSettings["stages"] = [
  ["New", 10, "Open", "Pipeline", 2],
  ["Talks", 60, "Open", "Best Case", 0],
  ["Won", 100, "Closed Won", "Closed", 0],
  ["Lost", 0, "Closed Lost", "Omitted", 0],
].map(([label, probability, category, forecastCategory, deals]) => ({
  value: String(label),
  label: String(label),
  probability: Number(probability),
  category: category as "Open",
  forecastCategory: String(forecastCategory),
  deals: Number(deals),
}));
const pipeline = (name: string, extra: Partial<PipelineRow> = {}): PipelineRow => ({
  id: name,
  name,
  value: name,
  isDefault: false,
  stages: ["New", "Talks", "Won", "Lost"],
  open: {},
  deals: 0,
  createdBy: "u",
  createdTime: "2026-01-01T00:00:00.000Z",
  modifiedBy: "u",
  modifiedTime: "2026-01-01T00:00:00.000Z",
  ...extra,
});
const success = { status: "success" } as const;
function show(
  pipelines: PipelineRow[] = [],
  actions: Partial<PipelineActions> = {},
  mapping = false,
) {
  const all: PipelineActions = {
    saveStages: vi.fn(async () => success),
    savePipeline: vi.fn(async () => success),
    reorder: vi.fn(async () => success),
    remove: vi.fn(async () => ({ state: success, result: { moved: 2, locked: 1 } })),
    ...actions,
  };
  render(
    <PipelinesScreen
      settings={{ revision: "r1", stages, pipelines }}
      categories={{ best_case: "Likely" }}
      actions={all}
      mapping={mapping}
    />,
  );
  return { actions: all, user: userEvent.setup() };
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });

it("shows three illustrated empty-state explanations before the create action", async () => {
  const { user } = show();
  const cards = screen.getAllByRole("listitem");
  expect(cards).toHaveLength(3);
  for (const card of cards) {
    expect(within(card).getByRole("heading")).toBeTruthy();
    expect(card.querySelector('svg[aria-hidden="true"] path')).toBeTruthy();
  }
  const create = button(/create/i);
  expect(cards[2]?.compareDocumentPosition(create)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await user.click(create);
  expect(screen.getByRole("dialog")).toBeTruthy();
});

it("changes, adds and orders stages in one save", async () => {
  const { actions, user } = show([], {}, true);
  const save = button("Save") as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  const probability = screen.getByRole("textbox", { name: "Probability (%): New" });
  await user.clear(probability);
  await user.type(probability, "150");
  expect(save.disabled).toBe(true);
  await user.clear(probability);
  await user.type(probability, "15");
  // Won and lost leave no choice; open stages name the categories as the organization does.
  const won = screen.getByRole("combobox", { name: "Forecast Category: Won" });
  expect((won as HTMLSelectElement).disabled).toBe(true);
  const talks = screen.getByRole("combobox", { name: "Forecast Category: Talks" });
  expect(
    within(talks)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Pipeline", "Likely", "Committed"]);
  await user.type(screen.getByRole("textbox", { name: "Stage Name: New stage" }), "Demo");
  await user.type(screen.getByRole("textbox", { name: "Probability (%): Demo" }), "30");
  await user.click(button("Move Demo up"));
  // A stage with deals stays; one without can go.
  expect((button("Remove New") as HTMLButtonElement).disabled).toBe(true);
  await user.click(button("Remove Talks"));
  await user.click(save);
  expect(actions.saveStages).toHaveBeenCalledWith("r1", [
    {
      value: "New",
      label: "New",
      probability: 15,
      category: "Open",
      forecastCategory: "Pipeline",
    },
    expect.objectContaining({ value: "Won" }),
    { label: "Demo", probability: 30, category: "Open", forecastCategory: "Pipeline" },
    expect.objectContaining({ value: "Lost" }),
  ]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(refresh).toHaveBeenCalled();
});

it("creates a pipeline with its stages in order and says what happens to deals", async () => {
  const { actions, user } = show();
  await user.click(button("Create New Pipeline"));
  const save = button("Save") as HTMLButtonElement;
  expect(screen.getByText(/Standard pipeline will be created/)).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: /Pipeline Name/ }), "Renewals");
  expect(save.disabled).toBe(true);
  await user.click(button("Stages"));
  await user.click(screen.getByRole("option", { name: "Talks" }));
  await user.click(screen.getByRole("option", { name: "New" }));
  await user.keyboard("{Escape}");
  await user.click(button("Move New up"));
  await user.click(button("Save"));
  expect(actions.savePipeline).toHaveBeenCalledWith("r1", {
    name: "Renewals",
    isDefault: false,
    stages: ["New", "Talks"],
  });
});

it("deletes a pipeline only after every used stage has a new one", async () => {
  const { actions, user } = show([
    pipeline("Standard", { isDefault: true, stages: ["New", "Won"] }),
    pipeline("Renewals", { open: { New: 1, Talks: 2 }, deals: 3 }),
  ]);
  expect((button("Delete the pipeline Standard") as HTMLButtonElement).disabled).toBe(true);
  await user.click(button("Delete the pipeline Renewals"));
  const confirm = button("Delete") as HTMLButtonElement;
  // The same stage is offered first; one the other pipeline lacks has to be chosen.
  expect(confirm.disabled).toBe(true);
  await user.selectOptions(screen.getByRole("combobox", { name: "New stage for Talks" }), "New");
  await user.click(confirm);
  expect(actions.remove).toHaveBeenCalledWith("r1", "Renewals", {
    to: "Standard",
    stages: { New: "New", Talks: "New" },
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("orders pipelines and shows why a change was refused", async () => {
  const { actions, user } = show(
    [pipeline("Standard", { isDefault: true }), pipeline("Renewals")],
    { reorder: vi.fn(async () => ({ status: "error" as const, message: "Changed meanwhile." })) },
  );
  await user.click(button("Move Renewals up"));
  expect(actions.reorder).toHaveBeenCalledWith("r1", ["Renewals", "Standard"]);
  expect((await screen.findByRole("alert")).textContent).toBe("Changed meanwhile.");
});
