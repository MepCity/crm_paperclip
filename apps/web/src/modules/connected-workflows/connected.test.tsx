import { type ConnectedWorkflow, emptyConnected } from "@crm/core/automation/connected";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ConnectedEditor } from "./connected-editor";
import { ConnectedList } from "./connected-list";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    createConnected: vi.fn(),
    saveConnectedDraft: vi.fn(),
    publishConnected: vi.fn(),
    discardConnectedDraft: vi.fn(),
    setConnectedActive: vi.fn(),
    deleteConnected: vi.fn(),
    loadConnectedRuns: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => "/crm/acme/settings/connected-workflow",
}));
vi.mock("./actions", () => actions);

const workflow: ConnectedWorkflow = {
  id: "w1",
  revision: 2,
  name: "Deal to order",
  description: "",
  module: "Deals",
  active: true,
  draft: null,
  published: emptyConnected("Deals"),
  publishedAt: "2026-12-01T09:00:00.000Z",
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T09:00:00.000Z",
};
const relations = [{ module: "Deals", related: ["Contacts", "Quotes"] }];
const choices = {
  module: "Deals" as const,
  fields: [],
  users: [],
  roles: [],
  groups: [],
  assignmentRules: [],
  emailTemplates: [],
  taskFields: [],
};
const show = (children: ReactNode, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>{children}</FormatProvider>
    </LanguageProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions))
    action.mockResolvedValue({ ok: true, value: workflow });
});
afterEach(cleanup);

it("offers only modules that are not primary yet, and says when there is nothing", async () => {
  const user = userEvent.setup();
  show(<ConnectedList orgSlug="acme" workflows={[]} users={[]} relations={relations} />, "tr");
  expect(screen.getByText("Herhangi bir Bağlı İş Akışı yapılandırılmadı.")).toBeTruthy();
  const table = within(screen.getByRole("table"));
  expect(table.getAllByRole("row")).toHaveLength(2);
  expect(table.getByRole("cell")).toHaveProperty("colSpan", 6);
  cleanup();
  show(
    <ConnectedList
      orgSlug="acme"
      workflows={[{ ...workflow, groups: 0 }]}
      users={[{ id: "ada", name: "Ada" }]}
      relations={relations}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Show Configuration" }));
  const setup = within(screen.getByRole("dialog"));
  expect(setup.getByRole("heading", { name: "Deal (2)" })).toBeTruthy();
  expect(setup.getByText("Quotes")).toBeTruthy();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Create New Connected Workflow" }));
  const primary = within(screen.getByRole("dialog")).getByRole("combobox");
  expect(within(primary).queryByRole("option", { name: "Deals" })).toBeNull();
  expect(within(primary).getByRole("option", { name: "Leads" })).toBeTruthy();
});

it("sends the triggers of the drawing and names the module at fault", async () => {
  const user = userEvent.setup();
  show(
    <ConnectedEditor orgSlug="acme" workflow={workflow} choices={{ Deals: choices }} runs={[]} />,
  );
  await user.click(screen.getByRole("button", { name: "Module: Deals" }));
  await user.click(screen.getByRole("button", { name: /Add trigger/ }));
  actions.publishConnected.mockResolvedValue({
    ok: false,
    message: null,
    fields: { "modules.0.triggers.0.actions": ["required"] },
  });
  await user.click(screen.getByRole("button", { name: "Publish" }));
  expect(actions.publishConnected.mock.calls[0]?.[3].definition.modules[0]).toMatchObject({
    module: "Deals",
    triggers: [{ on: "create" }],
  });
  expect((await screen.findByRole("alert")).textContent).toContain("Deals");
});
