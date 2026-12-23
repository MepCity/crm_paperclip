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

const { router, actions } = vi.hoisted(() => ({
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
const show = (tab: ActionTab, language: "en" | "tr" = "en") =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider format={DEFAULT_FORMAT}>
        <ActionLibraryPage
          orgSlug="acme"
          tab={tab}
          actions={[mark, free]}
          inline={[inline]}
          failures={[]}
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
  expect(row.getByText("City → Bursa")).toBeTruthy();
  expect(row.getByRole("link", { name: "Welcome" }).getAttribute("href")).toBe(
    "/crm/acme/settings/workflow-rules/r1",
  );
  expect(row.getByRole("button", { name: "Delete Mark city" })).toHaveProperty("disabled", true);
  await user.click(row.getByRole("button", { name: /Copy Mark city into its rules/ }));
  await user.click(screen.getByRole("button", { name: "Copy into rules and delete" }));
  expect(actions.releaseAction).toHaveBeenCalledWith("acme", mark.id);
  await user.click(screen.getByRole("button", { name: "Delete Unused" }));
  await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  expect(actions.deleteAction).toHaveBeenCalledWith("acme", "free");
});

it("makes a webhook with fixed values and shows what the server refused", async () => {
  const user = userEvent.setup();
  show("webhooks");
  await user.click(screen.getByRole("button", { name: "New Webhook" }));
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
