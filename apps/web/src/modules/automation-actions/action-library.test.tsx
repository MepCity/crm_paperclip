import type { ListedAction } from "@crm/core/automation";
import type { InlineAction } from "@crm/core/automation/model";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { ActionLibraryPage } from "./action-library";
import type { ActionTab } from "./tabs";

const { router, actions, rules } = vi.hoisted(() => ({
  rules: { setWebhookDelivery: vi.fn() },
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  actions: {
    loadActionChoices: vi.fn(),
    saveAction: vi.fn(),
    deleteAction: vi.fn(),
    releaseAction: vi.fn(),
    extractAction: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ orgSlug: "acme" }),
}));
vi.mock("./actions", () => actions);
vi.mock("@/modules/automation-rules/actions", () => rules);

const mark: ListedAction = {
  id: "0192f0aa-1111-7222-8333-444455556666",
  revision: 4,
  module: "Leads",
  name: "Mark city",
  description: "",
  action: { kind: "field_update", field: "City", value: "Bursa" },
  createdBy: "ada",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
  updatedAt: "2026-12-01T21:30:00.000Z",
  uses: [{ kind: "workflow", id: "r1", name: "Welcome" }],
  usage: { total: 3, failed: 1, notSent: 0, lastRunAt: null },
};
const free: ListedAction = { ...mark, id: "free", name: "Unused", uses: [] };
const inline: InlineAction = {
  rule: { id: "r1", name: "Welcome", revision: 7 },
  module: "Leads",
  place: { branch: 0, scheduled: null, index: 1 },
  action: { kind: "add_tags", tags: ["Hot"] },
};
const show = (tab: ActionTab, language: "en" | "tr" = "en", webhooks?: { enabled: boolean }) =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>
        <ActionLibraryPage
          orgSlug="acme"
          tab={tab}
          actions={[mark, free]}
          inline={[inline]}
          failures={[]}
          {...(webhooks ? { webhooks } : {})}
          names={{
            users: [],
            templates: [],
            functions: [],
            circuits: [],
            assignmentRules: [],
            fields: { Leads: { City: "City" } },
          }}
        />
      </FormatProvider>
    </LanguageProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of Object.values(actions)) action.mockResolvedValue({ ok: true, value: "id" });
  actions.loadActionChoices.mockResolvedValue({
    ok: true,
    value: {
      module: "Leads",
      fields: [],
      users: [],
      roles: [],
      groups: [],
      assignmentRules: [],
      emailTemplates: [],
      taskFields: [],
    },
  });
});
afterEach(cleanup);

it("lists where an action is used and keeps a used one from being deleted", async () => {
  const user = userEvent.setup();
  show("field-updates");
  const row = within(screen.getByRole("row", { name: /Mark city/ }));
  expect(row.getByText("Bursa")).toBeTruthy();
  await user.click(row.getByRole("button", { name: "Edit Mark city" }));
  expect(screen.getByRole("link", { name: "Welcome" }).getAttribute("href")).toBe(
    "/crm/acme/settings/workflow-rules/r1",
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(row.getByRole("button", { name: "More actions for Mark city" }));
  expect(screen.getByRole("menuitem", { name: "Delete" }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  await user.click(screen.getByRole("menuitem", { name: "Copy into rules and delete" }));
  await user.click(screen.getByRole("button", { name: "Copy into rules and delete" }));
  expect(actions.releaseAction).toHaveBeenCalledWith("acme", mark.id);
  await user.click(screen.getByRole("button", { name: "More actions for Unused" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  expect(actions.deleteAction).toHaveBeenCalledWith("acme", "free");
});

it("makes a webhook with fixed values and shows what the server refused", async () => {
  const user = userEvent.setup();
  show("webhooks");
  await user.click(screen.getByRole("button", { name: "Configure Webhook" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByLabelText("Name"), "Tell");
  await user.selectOptions(dialog.getByLabelText("Module"), "Leads");
  await user.selectOptions(await dialog.findByLabelText("Method"), "DELETE");
  await user.type(dialog.getByLabelText("URL"), "https://example.com/hook");
  await user.click(dialog.getByRole("button", { name: "+ Add value" }));
  await user.type(dialog.getByLabelText("Name of value 1"), "team");
  await user.type(dialog.getByLabelText("Value 1"), "north");
  actions.saveAction.mockResolvedValueOnce({
    ok: false,
    message: null,
    fields: { name: ["taken"] },
  });
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("already in use");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect(actions.saveAction).toHaveBeenLastCalledWith(
    "acme",
    {
      module: "Leads",
      name: "Tell",
      description: "",
      action: {
        kind: "webhook",
        method: "DELETE",
        url: "https://example.com/hook",
        fields: [],
        parameters: [{ name: "team", value: "north" }],
      },
    },
    undefined,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("saves a task action with assignee notification enabled", async () => {
  const user = userEvent.setup();
  show("tasks");
  await user.click(screen.getByRole("button", { name: "Create Task" }));
  const dialog = within(screen.getByRole("dialog", { name: "Create Task" }));
  await user.type(dialog.getByLabelText("Name"), "Follow up");
  await user.selectOptions(dialog.getByLabelText("Module"), "Leads");
  await user.type(await dialog.findByLabelText("Subject"), "Call back");
  const notify = dialog.getByRole<HTMLInputElement>("checkbox", { name: "Notify Assignee" });
  expect(notify.checked).toBe(false);
  await user.click(notify);
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect(actions.saveAction).toHaveBeenCalledWith(
    "acme",
    expect.objectContaining({
      action: expect.objectContaining({ kind: "create_task", notifyAssignee: true }),
    }),
    undefined,
  );
});

it("takes an action out of a rule, in Turkish", async () => {
  const user = userEvent.setup();
  show("rules", "tr");
  await user.click(screen.getByRole("button", { name: "Yeniden kullanılabilir yap" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByLabelText("Adı"), "Sıcak");
  await user.click(dialog.getByRole("button", { name: "Kaydet" }));
  expect(actions.extractAction).toHaveBeenCalledWith(
    "acme",
    { rule: "r1", revision: 7, place: inline.place },
    { name: "Sıcak", description: "" },
  );
});

it("keeps the delivery switch with the webhooks, for administrators only", async () => {
  const user = userEvent.setup();
  rules.setWebhookDelivery.mockResolvedValue({ ok: true });
  show("webhooks");
  expect(screen.queryByRole("switch", { name: "Send webhooks" })).toBeNull();
  cleanup();
  show("webhooks", "en", { enabled: false });
  await user.click(screen.getByRole("switch", { name: "Send webhooks" }));
  expect(rules.setWebhookDelivery).toHaveBeenCalledWith("acme", true);
  await user.click(screen.getByRole("button", { name: "Failures" }));
  expect(screen.getByText("No action has failed.")).toBeTruthy();
});

it("shows only the four kinds of the reference CRM as tabs", () => {
  show("alerts", "tr");
  expect(
    within(screen.getByRole("navigation", { name: "İşlemler" }))
      .getAllByRole("link")
      .map(({ textContent }) => textContent),
  ).toEqual(["E-posta Bildirimleri", "Görevler", "Alan Güncelleştirmeleri", "Web kancaları"]);
});

it("searches in the tasks only, and on the pages that are opened by address", () => {
  const searches = (tab: ActionTab) => {
    cleanup();
    show(tab);
    return screen.queryAllByRole("searchbox").length;
  };
  expect((["alerts", "field-updates", "webhooks"] as const).map(searches)).toEqual([0, 0, 0]);
  expect((["tasks", "functions"] as const).map(searches)).toEqual([1, 1]);
});
