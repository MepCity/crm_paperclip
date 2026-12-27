import type { ListedCircuit } from "@crm/core/circuits";
import { type Circuit, type CircuitRun, emptyCircuit } from "@crm/core/circuits/model";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { CircuitEditor } from "./circuit-editor";
import { CircuitList } from "./circuit-list";
import { addState, removeState } from "./draft";
import { CircuitRunView } from "./run-view";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    createCircuit: vi.fn(),
    saveCircuitDraft: vi.fn(),
    publishCircuit: vi.fn(),
    discardCircuitDraft: vi.fn(),
    setCircuitActive: vi.fn(),
    deleteCircuit: vi.fn(),
    testCircuit: vi.fn(),
    rerunCircuit: vi.fn(),
    stopCircuitRun: vi.fn(),
    retryCircuitRun: vi.fn(),
    loadCircuitRun: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => "/crm/acme/settings/circuits",
}));
vi.mock("./actions", () => actions);

const definition = emptyCircuit("State 1");
const circuit: Circuit = {
  id: "c1",
  name: "Welcome",
  description: "",
  active: true,
  draft: null,
  published: definition,
  version: 1,
  ownerId: "ada",
  publishedAt: "2026-12-01T09:00:00.000Z",
  revision: 3,
  updatedBy: "ada",
  updatedAt: "2026-12-01T09:00:00.000Z",
};
const listed: ListedCircuit = { ...circuit, uses: [], lastRun: null, running: 0 };
const run: CircuitRun = {
  id: "r1",
  circuitId: "c1",
  circuitName: "Welcome",
  version: 1,
  name: "",
  source: "automation",
  userId: "ada",
  status: "failed",
  reason: "function_failed",
  message: "boom",
  steps: 1,
  parentRunId: null,
  stoppedBy: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  finishedAt: "2026-12-01T09:00:05.000Z",
  definition,
  input: { id: "7" },
  output: null,
  readable: true,
  log: [
    {
      id: "s",
      number: 1,
      within: null,
      item: null,
      stateId: "s1",
      attempt: 1,
      status: "failed",
      settled: true,
      nextState: null,
      reason: "function_failed",
      message: "boom",
      input: { id: "7" },
      output: null,
      dueAt: null,
      createdAt: "2026-12-01T09:00:00.000Z",
      finishedAt: "2026-12-01T09:00:05.000Z",
      functionRunId: null,
      childRunId: null,
    },
  ],
};
const users = [{ id: "ada", name: "Ada" }];
const show = (children: ReactNode, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>{children}</FormatProvider>
    </LanguageProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions))
    action.mockResolvedValue({ ok: true, value: circuit });
});
afterEach(cleanup);

it("welcomes who has no circuit yet and makes the first one", async () => {
  const user = userEvent.setup();
  const { container } = show(<CircuitList orgSlug="acme" circuits={[]} users={users} />, "tr");
  const drawings = container.querySelectorAll('svg[width="325"][height="225"][aria-hidden="true"]');
  expect(drawings).toHaveLength(3);
  const start = screen.getByRole("button", { name: "Hemen Başlayın" });
  expect(start.classList.contains("text-success-text")).toBe(true);
  await user.click(start);
  await user.type(screen.getByRole("textbox", { name: "Devre Adı" }), "Karşılama");
  await user.click(screen.getByRole("button", { name: "Sonraki" }));
  expect(actions.createCircuit).toHaveBeenCalledWith("acme", {
    name: "Karşılama",
    description: "",
  });
  expect(router.push).toHaveBeenCalledWith("/crm/acme/settings/circuits/c1");
});

it("lists what starts a circuit and keeps a used one from being deleted", async () => {
  const user = userEvent.setup();
  show(
    <CircuitList
      orgSlug="acme"
      users={users}
      circuits={[
        { ...listed, uses: [{ kind: "workflow", id: "w1", name: "New lead" }] },
        { ...listed, id: "c2", name: "Free" },
      ]}
    />,
  );
  expect(screen.getByRole("link", { name: "New lead" }).getAttribute("href")).toBe(
    "/crm/acme/settings/workflow-rules/w1",
  );
  expect(screen.getByRole("button", { name: "Delete circuit Welcome" })).toHaveProperty(
    "disabled",
    true,
  );
  await user.click(screen.getByRole("button", { name: "Delete circuit Free" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  expect(actions.deleteCircuit).toHaveBeenCalledWith("acme", "c2");
});

it("adds a state after the last one, publishes it and names the state at fault", async () => {
  const user = userEvent.setup();
  actions.publishCircuit.mockResolvedValue({
    ok: false,
    message: null,
    fields: { "states.1": ["otherwise"] },
  });
  show(
    <CircuitEditor
      orgSlug="acme"
      circuit={circuit}
      owner="Ada"
      choices={{ functions: [], circuits: [] }}
    />,
  );
  await user.selectOptions(screen.getByRole("combobox", { name: "Add state" }), "branch");
  expect(screen.getByRole("textbox", { name: "State name" })).toHaveProperty("value", "State 2");
  await user.click(screen.getByRole("button", { name: "Publish" }));
  const sent = actions.publishCircuit.mock.calls[0]?.[3];
  expect(sent.definition.states[0].to).toBe(sent.definition.states[1].id);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "State 2: choose the state to go to if no condition fits",
  );
});

it("shows the circuit as text and takes only text it can read", async () => {
  const user = userEvent.setup();
  show(
    <CircuitEditor
      orgSlug="acme"
      circuit={circuit}
      owner="Ada"
      choices={{ functions: null, circuits: [] }}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Code" }));
  const code = screen
    .getAllByRole("textbox")
    .find((box) => (box as HTMLTextAreaElement).value?.includes('"states"')) as HTMLElement;
  await user.clear(code);
  await user.type(code, "{{");
  expect(screen.getByRole("alert").textContent).toContain("no valid JSON");
  expect(screen.getByRole("button", { name: "Publish" })).toHaveProperty("disabled", true);
  await user.clear(code);
  await user.click(code);
  await user.paste(
    JSON.stringify({
      start: "a",
      states: [{ kind: "success", id: "a", name: "Finished", x: 0, y: 0 }],
    }),
  );
  await user.click(screen.getByRole("button", { name: "Design" }));
  expect(screen.getByRole("button", { name: "Success: Finished" })).toBeTruthy();
});

it("tells why a run failed, in whose name it ran, and goes on where it stopped", async () => {
  const user = userEvent.setup();
  actions.retryCircuitRun.mockResolvedValue({ ok: true, value: { ...run, status: "done" } });
  show(<CircuitRunView orgSlug="acme" run={run} users={users} />);
  expect(screen.getByText(/with the rights of Ada/)).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("boom");
  await user.click(screen.getByRole("button", { name: "Retry from where it stopped" }));
  expect(actions.retryCircuitRun).toHaveBeenCalledWith("acme", "r1");
  expect(await screen.findByText("Succeeded")).toBeTruthy();
});

it("keeps the data of a run to those who may see it", () => {
  show(<CircuitRunView orgSlug="acme" run={{ ...run, readable: false }} users={users} />);
  expect(screen.getByText(/used the rights of somebody else/)).toBeTruthy();
  expect(screen.queryByText("Input")).toBeNull();
  expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
});

it("takes the lines to a state away together with it", () => {
  const added = addState(definition, "success", (number) => `State ${number}`, null);
  expect(added.definition.states[0]).toMatchObject({ to: added.id });
  expect(removeState(added.definition, added.id)).toEqual(definition);
  expect(removeState(added.definition, "s1").start).toBe(added.id);
});
