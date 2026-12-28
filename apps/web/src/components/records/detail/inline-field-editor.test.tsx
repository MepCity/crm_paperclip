import { randomUUID } from "node:crypto";
import { ValidationError } from "@crm/core/errors";
import type { FieldDataType, FieldDefinition, FieldValue, ListResult } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { isLeadInlineEditable } from "@/modules/leads/leads-inline-edit";
import { render } from "@/test/render";
import { DetailFieldRow } from "./detail-field-row";
import { InlineEditProvider } from "./inline-edit-context";
import { InlineFieldEditor } from "./inline-field-editor";

function field(type: FieldDataType = "text"): FieldDefinition {
  return {
    apiName: "Company",
    label: "Company",
    dataType: type,
    required: true,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: { view: true, edit: true, create: true, quickCreate: false },
    picklist: [{ storedValue: "Warm", displayValue: "Warm" }],
  };
}
function setup(
  type: FieldDataType = "text",
  value: FieldValue = "Old",
  save = vi.fn().mockResolvedValue(undefined),
) {
  const cancel = vi.fn();
  const complete = vi.fn();
  render(
    <InlineFieldEditor
      field={field(type)}
      value={value}
      onSave={save}
      onCancel={cancel}
      onComplete={complete}
    />,
  );
  return { cancel, complete, save, user: userEvent.setup() };
}
afterEach(cleanup);

test.each([
  "text",
  "email",
  "phone",
  "website",
  "textarea",
  "date",
  "integer",
  "double",
  "currency",
  "boolean",
  "ownerlookup",
  "picklist",
] as const)("%s uses its form input", (type) => {
  setup(
    type,
    type === "boolean" ? true : ["integer", "double", "currency"].includes(type) ? 12 : null,
  );
  expect(
    screen.getByRole(
      type === "boolean"
        ? "checkbox"
        : ["ownerlookup", "picklist"].includes(type)
          ? "button"
          : "textbox",
      { name: "Company" },
    ),
  ).toBeTruthy();
  if (type === "picklist")
    expect(screen.getByRole("listbox", { name: "Company choices" })).toBeTruthy();
});

test("Save and Enter send only the changed field; unchanged Save closes without a write", async () => {
  const { user, save, complete } = setup();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(save).not.toHaveBeenCalled();
  expect(complete).toHaveBeenCalledOnce();
  const input = screen.getByRole("textbox", { name: "Company" });
  await user.clear(input);
  await user.type(input, "New{Enter}");
  await waitFor(() => expect(save).toHaveBeenCalledWith({ Company: "New" }, { Company: "Old" }));
});

test.each(["Cancel", "Escape"])("%s discards without writing", async (action) => {
  const { user, save, cancel } = setup();
  await user.type(screen.getByRole("textbox"), "draft");
  if (action === "Cancel") await user.click(screen.getByRole("button", { name: "Cancel" }));
  else await user.keyboard("{Escape}");
  expect(cancel).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});

test("required and email validation use form messages and leave the editor open", async () => {
  const { user, save } = setup();
  await user.clear(screen.getByRole("textbox"));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("Company cannot be empty.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  cleanup();
  const email = setup("email", "valid@example.test");
  await email.user.clear(screen.getByRole("textbox"));
  await email.user.type(screen.getByRole("textbox"), "bad");
  await email.user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("Please enter a valid Company.")).toBeTruthy();
  expect(email.save).not.toHaveBeenCalled();
});

test("date is edited through the mask and saves the contract day", async () => {
  const { user, save, complete } = setup("date", "2026-02-15");
  const input = screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement;
  expect(input.value).toBe("15.02.2026");
  await user.clear(input);
  await user.type(input, "29.02.2024{Enter}");
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({ Company: "2024-02-29" }, { Company: "2026-02-15" }),
  );
  expect(complete).toHaveBeenCalledOnce();
});

test("an impossible day stays open with the format message in inline edit", async () => {
  const { user, save } = setup("date", null);
  await user.type(screen.getByRole("textbox", { name: "Company" }), "30.02.2026");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("Please enter a valid Company.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

test("deleting one character from a stored day keeps it and blocks the inline write", async () => {
  const { user, save, complete } = setup("date", "2026-02-15");
  const input = screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement;
  expect(input.value).toBe("15.02.2026");
  input.setSelectionRange(input.value.length, input.value.length);
  await user.type(input, "{Backspace}");
  expect(input.value).toBe("15.02.202");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByText("Please enter a valid Company.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

test.each([new ValidationError({ Company: ["Rejected field."] }), new Error("Update failed.")])(
  "server errors stay beneath the control",
  async (error) => {
    const { user, complete } = setup("text", "Old", vi.fn().mockRejectedValue(error));
    await user.type(screen.getByRole("textbox"), "new");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        error instanceof ValidationError ? "Rejected field." : "Update failed.",
      ),
    ).toBeTruthy();
    expect(complete).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox").getAttribute("aria-invalid")).toBe("true");
  },
);

test("pending save prevents duplicate requests and cancellation", async () => {
  let resolve!: () => void;
  const save = vi.fn(
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  const { user, cancel } = setup("text", "Old", save);
  await user.type(screen.getByRole("textbox"), "new");
  await user.dblClick(screen.getByRole("button", { name: "Save" }));
  expect(save).toHaveBeenCalledOnce();
  expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
  await user.keyboard("{Escape}");
  expect(cancel).not.toHaveBeenCalled();
  resolve();
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
});

test("another pencil cancels the previous draft; composite and system rows have no pencil", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  const other = { ...field(), apiName: "Other", label: "Other" };
  render(
    <InlineEditProvider eligible={isLeadInlineEditable} save={save}>
      {[
        field(),
        other,
        { ...field(), apiName: "Address", label: "Address" },
        { ...field(), apiName: "Modified_By", label: "Modified By" },
      ].map((f) => (
        <DetailFieldRow
          key={f.apiName}
          field={f}
          value="Old"
          layout="details"
          format={DEFAULT_FORMAT}
        />
      ))}
    </InlineEditProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Edit Company" }));
  await user.type(screen.getByRole("textbox"), "draft");
  await user.click(screen.getByRole("button", { name: "Edit Other" }));
  expect(screen.getAllByRole("textbox")).toHaveLength(1);
  expect(screen.getByRole("textbox", { name: "Other" })).toHaveProperty("value", "Old");
  expect(screen.queryByRole("button", { name: "Edit Address" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit Modified By" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

test("numeric Enter commits the current typed value before saving", async () => {
  const { user, save } = setup("integer", 12);
  const input = screen.getByRole("textbox", { name: "Company" });
  await user.clear(input);
  await user.type(input, "23{Enter}");
  await waitFor(() => expect(save).toHaveBeenCalledWith({ Company: 23 }, { Company: 12 }));
});

test("integer keeps a typed decimal and refuses the write with the format message", async () => {
  const { user, save, complete } = setup("integer", 12);
  const input = screen.getByRole("textbox", { name: "Company" });
  await user.clear(input);
  await user.type(input, "12.5");
  await user.tab();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((input as HTMLInputElement).value).toBe("12.5");
  expect(screen.getByText("Please enter a valid Company.")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

test("textarea Enter inserts a newline without saving", async () => {
  const { user, save } = setup("textarea", "Old");
  await user.type(screen.getByRole("textbox"), "{Enter}new");
  expect(save).not.toHaveBeenCalled();
});

test("Escape from the open picklist cancels the editor", async () => {
  const { user, cancel, save } = setup("picklist", "Warm");
  await user.keyboard("{Escape}");
  expect(cancel).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});

test.each(["email", "website"] as const)(
  "%s retains its link and a separate edit pencil",
  (type) => {
    render(
      <InlineEditProvider eligible={isLeadInlineEditable} save={vi.fn()}>
        <DetailFieldRow
          field={field(type)}
          value={type === "email" ? "person@example.test" : "https://example.test"}
          layout="details"
          format={DEFAULT_FORMAT}
        />
      </InlineEditProvider>,
    );
    expect(screen.getByRole("link").closest("button")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit Company" })).toBeTruthy();
  },
);

test("static demo error preserves focus while an opened editor takes focus", () => {
  render(<button type="button">Gallery control</button>);
  const control = screen.getByRole("button", { name: "Gallery control" });
  control.focus();
  const editor = render(
    <InlineFieldEditor
      field={field()}
      value=""
      initialError="Company cannot be empty."
      autoFocus={false}
      onSave={async () => {}}
      onCancel={() => {}}
      onComplete={() => {}}
    />,
  );
  expect(document.activeElement).toBe(control);
  editor.rerender(
    <InlineFieldEditor
      field={field()}
      value=""
      autoFocus
      onSave={async () => {}}
      onCancel={() => {}}
      onComplete={() => {}}
    />,
  );
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Company" }));
});

test("names owners in the lookup picker and picks a record by its name", async () => {
  const lookupField: FieldDefinition = {
    apiName: "Account_Name",
    label: "Account Name",
    dataType: "lookup",
    lookup: { module: "Accounts" },
    required: false,
    readOnly: false,
    unique: false,
    massUpdate: false,
    views: { view: true, create: true, edit: true, quickCreate: false },
  };
  const mockService = {
    getModule: vi.fn().mockResolvedValue({
      apiName: "Accounts",
      singularLabel: "Account",
      pluralLabel: "Accounts",
      fields: [
        { ...lookupField, dataType: "text", lookup: undefined },
        { ...lookupField, apiName: "Owner", label: "Account Owner", dataType: "ownerlookup" },
      ],
      layout: [],
    }),
    listViews: vi
      .fn()
      .mockResolvedValue([
        { id: "all", name: "All Accounts", isDefault: true, columns: ["Account_Name", "Owner"] },
      ]),
    list: vi.fn().mockResolvedValue({
      records: [{ id: "acc-1", fields: { Account_Name: "Acme Corp", Owner: "u-1" } }],
      moreRecords: false,
    }),
    count: vi.fn().mockResolvedValue(1),
  };
  render(
    <ApiProvider orgSlug="acme" service={mockService as unknown as ClientRecordService}>
      <InlineFieldEditor
        field={lookupField}
        value={null}
        lookupOwnerNames={{ "u-1": "Test Owner" }}
        onSave={async () => {}}
        onCancel={() => {}}
        onComplete={() => {}}
      />
    </ApiProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Open Account Name lookup" }));
  expect(await screen.findByRole("dialog", { name: "Choose Account" })).toBeTruthy();
  const name = await screen.findByText("Acme Corp");
  expect(screen.getByText("Test Owner")).toBeTruthy();
  await user.click(name);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Account Name" }).value).toBe(
    "Acme Corp",
  );
});

test.each(["choose", "blur", "Enter"])(
  "quiet lookup waits through typing before %s",
  async (action) => {
    type LookupAnswer = Pick<ListResult, "records" | "moreRecords">;
    let answer!: (result: LookupAnswer) => void;
    const list = vi.fn().mockReturnValue(
      new Promise<LookupAnswer>((resolve) => {
        answer = resolve;
      }),
    );
    const service = {
      list,
      listViews: async () => [{ id: "all", isDefault: true }],
      getModule: async () => ({ fields: [], sections: [] }),
    };
    const save = vi.fn().mockResolvedValue(undefined);
    render(
      <ApiProvider orgSlug="org" service={service as unknown as ClientRecordService}>
        <InlineFieldEditor
          quiet
          field={{ ...field("lookup"), lookup: { module: "Accounts" } }}
          value={null}
          onSave={save}
          onCancel={() => {}}
          onComplete={() => {}}
        />
      </ApiProvider>,
    );
    const user = userEvent.setup();
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Company" });
    await user.type(input, "North");
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByText(/No matching record for/)).toBeNull();
    expect(save).not.toHaveBeenCalled();

    if (action === "choose") {
      await act(async () =>
        answer({
          records: [{ id: "linked", fields: { Account_Name: "North Supply" } }],
          moreRecords: false,
        }),
      );
      await user.click(await screen.findByRole("option", { name: "North Supply" }));
      await waitFor(() =>
        expect(save).toHaveBeenCalledExactlyOnceWith(
          { Company: { module: "Accounts", id: "linked", name: "North Supply" } },
          { Company: null },
        ),
      );
    } else {
      if (action === "Enter") await user.keyboard("{Enter}");
      else act(() => input.blur());
      expect(await screen.findByText(/No matching record for "North"/)).toBeTruthy();
      await act(async () => answer({ records: [], moreRecords: false }));
      expect(save).not.toHaveBeenCalled();
    }
  },
);

test.each(["blur", "Enter", "Tab"])("quiet lookup saves a clear on %s", async (action) => {
  const reference = { module: "Accounts", id: "linked", name: "North Supply" };
  const save = vi.fn().mockResolvedValue(undefined);
  const complete = vi.fn();
  const service = {
    listViews: async () => [{ id: "all", isDefault: true }],
    getModule: async () => ({ fields: [], sections: [] }),
    list: async () => ({ records: [{ id: "other", fields: { Account_Name: "Other Supply" } }] }),
  };
  render(
    <ApiProvider orgSlug="org" service={service as unknown as ClientRecordService}>
      <InlineFieldEditor
        quiet
        field={{ ...field("lookup"), required: false, lookup: { module: "Accounts" } }}
        value={reference}
        onSave={save}
        onCancel={() => {}}
        onComplete={complete}
      />
    </ApiProvider>,
  );
  const user = userEvent.setup();
  const input = screen.getByRole("textbox", { name: "Company" });
  await user.clear(input);
  await screen.findByRole("option", { name: "Other Supply" });
  expect(save).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  if (action === "blur") act(() => input.blur());
  else await user.keyboard(`{${action}}`);
  await waitFor(() =>
    expect(save).toHaveBeenCalledExactlyOnceWith({ Company: null }, { Company: reference }),
  );
  expect(complete).toHaveBeenCalledOnce();
});

test("quiet lookup stays open after erasing the last character from an empty cell", async () => {
  const save = vi.fn();
  const complete = vi.fn();
  render(
    <InlineFieldEditor
      quiet
      field={{ ...field("lookup"), required: false, lookup: { module: "Accounts" } }}
      value={null}
      onSave={save}
      onCancel={() => {}}
      onComplete={complete}
    />,
  );
  const user = userEvent.setup();
  const input = screen.getByRole("textbox", { name: "Company" });
  await user.type(input, "A{Backspace}New");
  expect(input).toHaveProperty("value", "New");
  expect(document.activeElement).toBe(input);
  expect(save).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

test.each(["empty", "cleared"])(
  "Enter submits quick create from a %s inline lookup",
  async (kind) => {
    const records = createFixtureRecordService({
      orgId: randomUUID(),
      orgSlug: "org",
      orgName: "Example",
      userId: "user",
      role: "admin",
    });
    const service = createClientRecordService(records, { listUsers: async () => [] });
    const value =
      kind === "cleared" ? { module: "Accounts", id: "old", name: "Old account" } : null;
    const save = vi.fn().mockResolvedValue(undefined);
    const complete = vi.fn();
    render(
      <ApiProvider orgSlug="org" service={service}>
        <InlineFieldEditor
          quiet
          field={{ ...field("lookup"), required: false, lookup: { module: "Accounts" } }}
          value={value}
          onSave={save}
          onCancel={() => {}}
          onComplete={complete}
        />
      </ApiProvider>,
    );
    const user = userEvent.setup();
    if (value) await user.clear(screen.getByRole("textbox", { name: "Company" }));
    await user.click(await screen.findByRole("option", { name: "New Account" }));
    const dialog = await screen.findByRole("dialog", { name: "Create Account" });
    await user.type(within(dialog).getByRole("textbox", { name: "Account Name" }), "North Parts");
    expect(save).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith(
        { Company: { module: "Accounts", id: expect.any(String), name: "North Parts" } },
        { Company: value },
      ),
    );
    expect(complete).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Create Account" })).toBeNull();
  },
);

test("a revealed value is editable while the save still carries the read projection", async () => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(
    <InlineFieldEditor
      field={field("text")}
      value="Revealed"
      seenValue="********"
      onSave={onSave}
      onCancel={() => {}}
      onComplete={() => {}}
    />,
  );
  const user = userEvent.setup();
  const input = screen.getByRole("textbox", { name: "Company" });
  await user.clear(input);
  await user.type(input, "Changed");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(onSave).toHaveBeenCalledWith({ Company: "Changed" }, { Company: "********" }),
  );
});
