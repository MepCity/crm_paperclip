import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { stubServer } from "@/test/server";
import { ApprovalProcessFormScreen } from "./approval-process-form-screen";
import { PROCESS_MODULES } from "./modules";
import { ReviewProcessFormScreen } from "./review-process-form-screen";
import { testProcess } from "./test-process";
import type { ApprovalProcess } from "./types";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push }) }));

const PATH = "/crm/v2.1/settings/approval_processes";
const GROUP = "22222222-2222-4222-8222-222222222222";

/** Only the network is replaced: the screen brings its own hooks and providers. */
function serve(stored?: ApprovalProcess) {
  return stubServer({
    [`GET ${PATH}/actions/options`]: () => ({
      users: [{ id: "user-1", name: "Approver One", email: "approver-one@example.test" }],
      roles: [{ id: "11111111-1111-4111-8111-111111111111", name: "Sales Manager" }],
      groups: [{ id: GROUP, name: "Finance" }],
    }),
    [`GET ${PATH}/actions/options?module=Deals`]: () => ({ functions: [], savedActions: [] }),
    [`GET ${PATH}/process-1`]: () => stored,
    [`POST ${PATH}`]: (call) => ({ ...testProcess(), ...(call.body as object) }),
    [`PATCH ${PATH}/process-1`]: (call) => ({ ...testProcess(), ...(call.body as object) }),
    "POST /crm/v2.1/settings/review_processes": (call) => call.body,
  });
}
const saved = (server: ReturnType<typeof serve>, method = "POST") =>
  server.calls.find((call) => call.method === method)?.body as Record<string, unknown>;
const save = () => screen.getByRole("button", { name: "Save" });

afterEach(() => {
  cleanup();
  push.mockClear();
  vi.unstubAllGlobals();
});

describe("process form", () => {
  it("creates a process with conditions, two steps and field updates", async () => {
    const user = userEvent.setup();
    const server = serve();
    render(<ApprovalProcessFormScreen orgSlug="test-org" />);
    await user.type(await screen.findByLabelText("Process name"), "Discounts");
    await user.click(screen.getByLabelText("Records that meet these conditions"));
    await screen.findByRole("option", { name: "Amount" });
    await user.selectOptions(screen.getByLabelText("Field 1"), "Amount");
    await user.selectOptions(screen.getByLabelText("Operator 1"), "greater_equal");
    await user.type(screen.getByLabelText("Value 1"), "50000");
    await user.click(screen.getByRole("button", { name: "+ Add condition" }));
    await user.selectOptions(screen.getByLabelText("Match conditions"), "or");
    await user.selectOptions(screen.getByLabelText("Field 2"), "Stage");
    await user.selectOptions(screen.getByLabelText("Value 2"), "Closed Won");
    await user.click(screen.getByRole("checkbox", { name: /Approver One/ }));
    await user.click(screen.getByRole("button", { name: "+ Add Step" }));
    await user.selectOptions(screen.getByLabelText("Step 2 approver type"), "groups");
    await user.click(screen.getByRole("checkbox", { name: "Finance" }));
    await user.selectOptions(screen.getByLabelText("Step 2 rule"), "all");
    await user.selectOptions(screen.getByLabelText("Stage order"), "parallel");
    const approved = within(screen.getByRole("region", { name: /^Actions$/ }));
    await user.selectOptions(
      approved.getByLabelText(/When Approved:.*Add Action/i),
      "field_update",
    );
    await user.selectOptions(approved.getByLabelText("Field"), "Next_Step");
    await user.type(approved.getByLabelText("Value"), "Send contract");
    await user.click(save());

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/crm/test-org/settings/approval-processes"),
    );
    expect(saved(server)).toMatchObject({
      name: "Discounts",
      module: "Deals",
      trigger: "create_or_edit",
      active: true,
      description: "",
      rules: [
        {
          criteria: {
            kind: "criteria",
            criteria: {
              groupOperator: "or",
              group: [
                { field: "Amount", comparator: "greater_equal", value: 50000 },
                { field: "Stage", comparator: "equal", value: "Closed Won" },
              ],
            },
          },
          steps: [
            { name: "Step 1", approvers: { kind: "users", refs: ["user-1"] }, rule: "any" },
            { name: "Step 2", approvers: { kind: "groups", refs: [GROUP] }, rule: "all" },
          ],
          onApprove: [{ kind: "field_update", field: "Next_Step", value: "Send contract" }],
          onReject: [],
          flow: "parallel",
          approverEdit: { kind: "off" },
          editRejected: true,
        },
      ],
    });
  });

  it("says what is missing instead of sending a half-filled process", async () => {
    const user = userEvent.setup();
    const server = serve();
    render(<ApprovalProcessFormScreen orgSlug="test-org" />);
    await screen.findByRole("option", { name: "Leads" });
    await user.click(await screen.findByLabelText("Records that meet these conditions"));
    await waitFor(() => expect(save()).toHaveProperty("disabled", false));
    await user.click(save());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Enter a process name.");
    expect(alert.textContent).toContain("Complete every condition");
    expect(alert.textContent).toContain("Choose at least one approver for step 1.");
    expect(saved(server)).toBeUndefined();
  });

  it("loads a stored process, keeps nested conditions and saves only the change", async () => {
    const user = userEvent.setup();
    const criteria: ApprovalProcess["criteria"] = {
      kind: "criteria",
      criteria: {
        groupOperator: "and",
        group: [
          { field: "Amount", comparator: "greater_than", value: 10 },
          {
            groupOperator: "or",
            group: [
              { field: "Stage", comparator: "equal", value: "Closed Won" },
              { field: "Stage", comparator: "equal", value: "Closed Lost" },
            ],
          },
        ],
      },
    };
    const server = serve(testProcess({ criteria }));
    render(<ApprovalProcessFormScreen orgSlug="test-org" processId="process-1" />);
    const name = await screen.findByLabelText("Process name");
    expect(name).toHaveProperty("value", "Big deals");
    expect(screen.getByText(/These conditions are nested/)).toBeTruthy();
    await user.clear(name);
    await user.type(name, "Renamed");
    await waitFor(() => expect(save()).toHaveProperty("disabled", false));
    await user.click(save());
    await waitFor(() => expect(saved(server, "PATCH")).toBeTruthy());
    expect(saved(server, "PATCH")).toMatchObject({ name: "Renamed", rules: [{ criteria }] });
  });

  it("edits two rules independently and saves their new order explicitly", async () => {
    const user = userEvent.setup();
    const server = serve();
    render(<ApprovalProcessFormScreen orgSlug="test-org" />);
    await user.type(await screen.findByLabelText("Process name"), "Ordered rules");
    await user.type(screen.getByLabelText("Description"), "Two routes for approval");
    expect(screen.queryByRole("button", { name: "Reorder Rules" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Step 1 approver type"), "record_owner");
    await user.click(screen.getByRole("button", { name: "Add Rule" }));
    await user.selectOptions(screen.getByLabelText("Step 1 approver type"), "hierarchy");
    await user.type(screen.getByLabelText("Number of levels"), "0");
    await user.click(screen.getByRole("button", { name: "Reorder Rules" }));
    await user.click(screen.getByRole("button", { name: "Move rule 2 up" }));
    expect(saved(server)).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Save New Order" }));
    await waitFor(() =>
      expect(saved(server)).toMatchObject({
        description: "Two routes for approval",
        rules: [
          { steps: [{ approvers: { kind: "hierarchy", levels: 10 } }] },
          { steps: [{ approvers: { kind: "record_owner" } }] },
        ],
      }),
    );
  });

  it.each(PROCESS_MODULES)("offers the fields of %s", async (module) => {
    const user = userEvent.setup();
    serve();
    render(<ReviewProcessFormScreen orgSlug="test-org" />);
    await user.selectOptions(await screen.findByLabelText("Module"), module);
    const fields = screen.getByRole("region", { name: "Fields to Review" });
    await waitFor(() => expect(within(fields).getAllByRole("checkbox").length).toBeGreaterThan(3));
  });

  it("creates a review process with the fields to check", async () => {
    const user = userEvent.setup();
    const server = serve();
    render(<ReviewProcessFormScreen orgSlug="test-org" />);
    await user.type(await screen.findByLabelText("Process name"), "Check deals");
    await user.click(await screen.findByRole("checkbox", { name: "Amount" }));
    await user.selectOptions(screen.getByLabelText("Step 1 approver type"), "record_owner_manager");
    await user.click(save());
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(saved(server)).toMatchObject({
      reviewFields: ["Amount"],
      criteria: { kind: "all_records" },
      steps: [{ approvers: { kind: "record_owner_manager", refs: [] } }],
    });
  });
});
