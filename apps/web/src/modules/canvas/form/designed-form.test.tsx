import { build, field } from "@crm/core/canvas/build";
import { emptyDefinition } from "@crm/core/canvas/model";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { RecordFormScreen } from "@/components/records/form/record-form-screen";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { accountsScreenDefinition } from "@/modules/accounts/definition";
import { render } from "@/test/render";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const design = build(emptyDefinition({ kind: "form", listStyle: null }).page, [
  field("Account_Name", { label: "top" }),
  {
    type: "tabs",
    children: [
      { type: "tab", title: { text: "Work" }, children: [field("Work")] },
      { type: "tab", title: { text: "Details" }, children: [field("Description")] },
    ],
  },
  field("Phone"),
]);

test.each(["create", "edit", "clone"] as const)(
  "%s sends the same values, including the subform, through both arrangements",
  async (intent) => {
    const outcomes: RecordInput[] = [];
    for (const designed of [false, true]) {
      const ctx = {
        orgId: `canvas-form-${intent}-${designed}`,
        orgSlug: "canvas-test",
        orgName: "Canvas Test",
        userId: "member",
        role: "admin" as const,
      };
      await addTestFields(ctx, "Accounts", [
        {
          ...fieldBase,
          apiName: "Work",
          label: "Work",
          dataType: "subform",
          acceptsJsonArray: true,
          massUpdate: false,
          subform: {
            type: "standard",
            maxRows: 3,
            reorder: false,
            columns: [{ apiName: "Task", label: "Task", dataType: "text", required: true }],
          },
        },
      ]);
      const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
      const source = await fixture.create("Accounts", {
        Account_Name: "Source",
        Phone: "111",
        Description: "Allowed",
      });
      const service = createClientRecordService(fixture, {
        listUsers: async () => [
          { userId: ctx.userId, name: "Member", email: "member@example.test" },
        ],
      });
      const metadata = await service.getModule("Accounts");
      vi.spyOn(service, "getModule").mockResolvedValue({
        ...metadata,
        layoutRules: [
          {
            id: "show-phone",
            name: "Show phone",
            primaryField: "Account_Name",
            conditions: [
              {
                criteria: { field: "Account_Name", comparator: "equal", value: "Show phone" },
                showFields: ["Phone"],
                showSections: [],
                requireFields: [],
              },
            ],
          },
        ],
        validationRules: [
          {
            id: "check-description",
            field: "Description",
            executesOn: "create_edit",
            criteria: { field: "Description", comparator: "equal", value: "Refused" },
            message: "Choose another description.",
          },
        ],
      });
      const create = vi.spyOn(service, "create");
      const update = vi.spyOn(service, "update");
      const navigate = vi.fn();
      const rowId = vi
        .spyOn(crypto, "randomUUID")
        .mockReturnValue("00000000-0000-4000-8000-000000000001");
      render(
        <ApiProvider orgSlug={ctx.orgSlug} service={service}>
          <RecordFormScreen
            canvasDefinition={designed ? design : undefined}
            currentUserId={ctx.userId}
            recordId={intent === "edit" ? source.id : undefined}
            cloneSourceId={intent === "clone" ? source.id : undefined}
            config={{
              module: "Accounts",
              rules: accountsScreenDefinition.form.rules,
              navigate,
              paths: { detail: (id) => id, create: "create", cancel: "list" },
            }}
          />
        </ApiProvider>,
      );
      const name = await screen.findByRole("textbox", { name: "Account Name" });
      expect(screen.queryByRole("textbox", { name: "Phone" })).toBeNull();
      fireEvent.change(name, { target: { value: "Show phone" } });
      expect(screen.getByRole("textbox", { name: "Phone" })).toBeDefined();
      fireEvent.change(name, { target: { value: "Write" } });
      expect(screen.queryByRole("textbox", { name: "Phone" })).toBeNull();
      fireEvent.change(screen.getByLabelText("Task, row 1"), { target: { value: "Check" } });
      if (designed) fireEvent.click(screen.getByRole("tab", { name: "Details" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
        target: { value: "Refused" },
      });
      if (designed) fireEvent.click(screen.getByRole("tab", { name: "Work" }));
      const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
      save();
      expect(await screen.findByText("Choose another description.")).toBeDefined();
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Description" })),
      );
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
        target: { value: "Accepted" },
      });
      save();
      await waitFor(() => expect(navigate).toHaveBeenCalled());
      const input = intent === "edit" ? update.mock.calls[0]?.[2] : create.mock.calls[0]?.[1];
      expect(input).toMatchObject({
        Account_Name: "Write",
        Description: "Accepted",
        Work: [{ Task: "Check" }],
      });
      expect(input).not.toHaveProperty("Phone");
      if (!input) throw new Error("The form did not save");
      outcomes.push(input);
      rowId.mockRestore();
      cleanup();
    }
    expect(outcomes[1]).toEqual(outcomes[0]);
  },
  30_000,
);

test("a newly required field outside the design is editable below it", async () => {
  const ctx = {
    orgId: "canvas-form-required",
    orgSlug: "canvas-test",
    orgName: "Canvas Test",
    userId: "member",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] });
  const source = await fixture.create("Accounts", {
    Account_Name: "Source",
    Website: "https://example.test",
  });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [{ userId: ctx.userId, name: "Member", email: "member@example.test" }],
  });
  const metadata = await service.getModule("Accounts");
  vi.spyOn(service, "getModule").mockResolvedValue({
    ...metadata,
    fields: metadata.fields.map((item) =>
      item.apiName === "Phone" ? { ...item, required: true } : item,
    ),
  });
  const save = vi.spyOn(service, "update");
  const compact = build(emptyDefinition({ kind: "form", listStyle: null }).page, [
    field("Account_Name"),
  ]);
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        canvasDefinition={compact}
        currentUserId={ctx.userId}
        recordId={source.id}
        config={{
          module: "Accounts",
          rules: accountsScreenDefinition.form.rules,
          navigate: vi.fn(),
          paths: { detail: (id) => id, create: "create", cancel: "list" },
        }}
      />
    </ApiProvider>,
  );
  const phone = await screen.findByRole("textbox", { name: "Phone" });
  expect(phone.closest("[data-record-form-section]")?.textContent).toContain("Additional fields");
  expect(screen.queryByRole("textbox", { name: "Website" })).toBeNull();
  fireEvent.change(phone, { target: { value: "5550100" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0]?.[2]).toEqual({ Phone: "5550100" });
});

test("the footer switches between the standard view and the design, and keeps what was typed", async () => {
  const ctx = {
    ...{ orgId: "canvas-form-views", orgSlug: "canvas-test", orgName: "Canvas Test" },
    ...{ userId: "member", role: "admin" as const },
  };
  const service = createClientRecordService(
    createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] }),
    {
      listUsers: async () => [{ userId: ctx.userId, name: "Member", email: "member@example.test" }],
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("fetch", async (path: string) =>
    Response.json(
      String(path).includes("/canvas/form/")
        ? {
            design: {
              id: "d",
              name: "Short form",
              readyKey: null,
              listStyle: null,
              definition: design,
            },
          }
        : {},
    ),
  );
  const navigate = vi.fn();
  const show = () =>
    render(
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <RecordFormScreen
          canvasOrgSlug={ctx.orgSlug}
          currentUserId={ctx.userId}
          config={{
            module: "Accounts",
            inventoryChrome: true,
            rules: accountsScreenDefinition.form.rules,
            navigate,
            paths: { detail: (id) => id, create: "create", cancel: "list" },
          }}
        />
      </ApiProvider>,
    );
  const user = userEvent.setup();
  const choose = async (open: string, next: string) => {
    await user.click(await screen.findByRole("button", { name: open }));
    expect(screen.getAllByRole("menuitemradio").map(({ textContent }) => textContent)).toEqual([
      "Standard View",
      "Short form",
    ]);
    expect(screen.getByRole("menuitemradio", { checked: true }).textContent).toBe(open);
    await user.click(screen.getByRole("menuitemradio", { name: next }));
  };
  const name = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Account Name" });
  show();
  await screen.findByRole("tab", { name: "Details" });
  await user.type(name(), "Typed");
  await choose("Short form", "Standard View");
  expect(screen.queryByRole("tab", { name: "Details" })).toBeNull();
  expect(name().value).toBe("Typed");
  cleanup();
  // The choice stays for the next form.
  show();
  await choose("Standard View", "Short form");
  expect(screen.getByRole("tab", { name: "Details" })).toBeDefined();
  expect(navigate).not.toHaveBeenCalled();
}, 30_000);
