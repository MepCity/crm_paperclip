import type { ClientPermissions } from "@crm/core/access";
import { CustomizationService } from "@crm/core/customization";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from "@crm/core/errors";
import { DOTTED_DAY_FIRST_FORMAT } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { PermissionsProvider } from "@/lib/access";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { errorLocalizer } from "@/lib/api/error-language";
import { decodeError, encodeError, UnexpectedApiError } from "@/lib/api/wire/errors";
import { FormatProvider } from "@/lib/format-context";
import { withCustomAddressDetails } from "@/lib/records/composite-address-detail";
import { contactsFormRules } from "@/modules/contacts/contacts-form-rules";
import { dealsFormRules } from "@/modules/deals/deals-form-rules";
import { buildInventoryDetailSections } from "@/modules/inventory/detail-sections";
import { leadsFormRules, leadsFormFields as names } from "@/modules/leads/leads-form-rules";
import { tasksFormRules } from "@/modules/tasks/tasks-form-rules";
import { render } from "@/test/render";
import { FORM_SAVE_GENERIC_ERROR_MESSAGE } from "./form-save-error";
import { canQuickCreate, QuickCreateDialog } from "./quick-create-dialog";
import { type RecordFormConfig, RecordFormScreen } from "./record-form-screen";

import { SelectUserDialog } from "./select-user-dialog";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));

let counter = 0;
function harness(
  record?: RecordData,
  options: Partial<RecordFormConfig> & {
    formMode?: "edit" | "clone";
    requiredFields?: readonly string[];
    /** The metadata picklists are empty for country/state until the database adapter lands. */
    picklists?: Readonly<Record<string, readonly string[]>>;
  } = {},
  permissions: ClientPermissions | null = null,
) {
  const ctx = {
    orgId: `form-screen-${++counter}`,
    orgSlug: "form-screen",
    orgName: "Form Screen",
    userId: "form-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, {
    listMemberIds: async () => [ctx.userId, "other-user"],
  });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [
      { userId: ctx.userId, name: "Form Author", email: "author@example.test" },
      { userId: "other-user", name: "Other User", email: "other@example.test" },
    ],
  });
  const navigate = vi.fn();
  const { formMode, picklists, requiredFields, ...configOptions } = options;
  const config: RecordFormConfig = {
    module: "Leads",
    rules: leadsFormRules,
    paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
    navigate,
    ...configOptions,
  };
  if (picklists || requiredFields) {
    vi.spyOn(service, "getModule").mockImplementation(async (moduleName) => {
      const metadata = await fixture.getModule(moduleName);
      return {
        ...metadata,
        fields: metadata.fields.map((field) => {
          const values = picklists?.[field.apiName];
          return {
            ...field,
            ...(requiredFields?.includes(field.apiName) ? { required: true } : {}),
            ...(values
              ? { picklist: values.map((value) => ({ displayValue: value, storedValue: value })) }
              : {}),
          };
        }),
      };
    });
  }
  if (record) vi.spyOn(service, "get").mockResolvedValue(record);
  const mode = formMode ?? (record ? "edit" : "create");
  render(
    <PermissionsProvider permissions={permissions}>
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <RecordFormScreen
          config={config}
          currentUserId={ctx.userId}
          recordId={mode === "edit" ? record?.id : undefined}
          cloneSourceId={mode === "clone" ? record?.id : undefined}
        />
      </ApiProvider>
    </PermissionsProvider>,
  );
  return { service, fixture, navigate };
}
async function ready(title = /^(Create|Edit|Clone) Lead$/) {
  await screen.findByRole("heading", { name: title });
}
async function required() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("textbox", { name: "Company" }));
  await user.paste("Synthetic Company");
  await user.click(screen.getByRole("textbox", { name: "Last Name" }));
  await user.paste("Synthetic Lead");
  return user;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("create starts with session owner/null picklists and saves through the service port", async () => {
  const { service, navigate } = harness();
  const create = vi.spyOn(service, "create");
  await ready();
  expect(screen.getByRole("button", { name: "Lead Owner" }).textContent).toContain("Form Author");
  expect(screen.getByRole("button", { name: "Lead Source" }).textContent).toContain("-None-");
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^detail:/)));
  expect(create).toHaveBeenCalledTimes(1);
  expect(create.mock.calls[0]?.[1]).toMatchObject({
    Company: "Synthetic Company",
    Last_Name: "Synthetic Lead",
    [names.owner]: "form-author",
    Lead_Source: null,
  });
  expect(create.mock.calls[0]?.[1]).not.toHaveProperty(names.address);
  expect(create.mock.calls[0]?.[1]).not.toHaveProperty(names.connected);
  // Metadata loads and renders the complete form before the write assertion.
}, 30_000);

test("edit initializes saved values and submits only changed fields", async () => {
  const record = {
    id: "saved-record",
    fields: {
      Company: "Before",
      Last_Name: "Saved Lead",
      [names.owner]: "other-user",
      [names.salutation]: "Mr.",
      [names.firstName]: "Saved",
      Lead_Source: null,
    },
  };
  const { service, navigate } = harness(record);
  const update = vi.spyOn(service, "update").mockResolvedValue(record);
  await ready();
  expect((screen.getByRole("textbox", { name: "First Name" }) as HTMLInputElement).value).toBe(
    "Saved",
  );
  expect(screen.getByRole("button", { name: "Salutation" }).textContent).toContain("Mr.");
  expect(screen.getByRole("button", { name: "Lead Owner" }).textContent).toContain("Other User");
  const user = userEvent.setup();
  const company = screen.getByRole("textbox", { name: "Company" });
  await user.clear(company);
  await user.click(company);
  await user.paste("After");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith(
      "Leads",
      record.id,
      { Company: "After" },
      { seen: { Company: record.fields.Company ?? null } },
    ),
  );
  expect(navigate).toHaveBeenCalledWith(`detail:${record.id}`);
});

test.each([
  ["conflict", new ConflictError("That email is already in use."), "That email is already in use."],
  ["forbidden", new ForbiddenError("You cannot create leads."), "You cannot create leads."],
  ["not found", new NotFoundError("This lead was deleted."), "This lead was deleted."],
  ["unexpected api", new UnexpectedApiError(502), FORM_SAVE_GENERIC_ERROR_MESSAGE],
  [
    "schema revision",
    decodeError(409, {
      code: "SCHEMA_REVISION_MISMATCH",
      status: "error",
      details: { revision: "next:2" },
      message: "stale",
    }),
    "The module fields have changed. Refresh the form before saving. Your draft has been kept.",
  ],
  ["network", new TypeError("Failed to fetch"), FORM_SAVE_GENERIC_ERROR_MESSAGE],
])(
  "non-field save error %s keeps values, re-enables actions and shows the banner",
  async (_label, rejected, message) => {
    const { service, navigate } = harness();
    vi.spyOn(service, "create").mockRejectedValue(rejected);
    await ready();
    const user = await required();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const banner = await screen.findByRole("alert");
    expect(banner.hasAttribute("data-record-form-error-banner")).toBe(true);
    expect(banner.textContent).toBe(
      message + (_label === "schema revision" ? "Refresh fields" : ""),
    );
    expect((screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement).value).toBe(
      "Synthetic Company",
    );
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(navigate).not.toHaveBeenCalled();
    if (_label === "schema revision") {
      await user.click(screen.getByRole("button", { name: "Refresh fields" }));
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect((screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement).value).toBe(
        "Synthetic Company",
      );
    }
  },
);

test("a second Save after the record was created but before the page changed writes nothing", async () => {
  const { service, navigate } = harness();
  const create = vi.spyOn(service, "create");
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^detail:/)));
  // The navigation is still on its way; the form stays on screen for a moment.
  await user.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.submit(screen.getByRole("textbox", { name: "Company" }).closest("form") as HTMLElement);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(create).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledTimes(1);
});

test("an ended session keeps the draft, says so, and a later Save writes once", async () => {
  const { service, navigate } = harness();
  const create = vi
    .spyOn(service, "create")
    .mockRejectedValueOnce(new UnauthenticatedError())
    .mockResolvedValueOnce({ id: "saved-after-sign-in", fields: {} });
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Your session has ended");
  expect((screen.getByRole("textbox", { name: "Last Name" }) as HTMLInputElement).value).toBe(
    "Synthetic Lead",
  );
  expect(navigate).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("detail:saved-after-sign-in"));
  expect(create).toHaveBeenCalledTimes(2);
});

test("clears the banner at the start of a later save attempt", async () => {
  const { service, navigate } = harness();
  vi.spyOn(service, "create")
    .mockRejectedValueOnce(new ConflictError("Temporary failure."))
    .mockResolvedValueOnce({ id: "saved-after-retry", fields: {} });
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("detail:saved-after-retry"));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("duplicate field validation shows inline error without a banner", async () => {
  const { service } = harness();
  vi.spyOn(service, "create").mockRejectedValue(
    Object.assign(new ConflictError("A lead with this email already exists."), {
      fieldErrors: { Email: ["A lead with this email already exists."] },
    }),
  );
  await ready();
  const user = await required();
  await user.click(screen.getByRole("textbox", { name: "Email" }));
  await user.paste("taken@example.test");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("A lead with this email already exists.");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("field validation remains on form, shows messages and focuses the first visible error", async () => {
  const { service, navigate } = harness();
  vi.spyOn(service, "create").mockRejectedValue(
    new ValidationError({ Last_Name: ["Last name required"], Company: ["Company required"] }),
  );
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Company required");
  expect(screen.getByText("Last name required")).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Company" })),
  );
  expect(navigate).not.toHaveBeenCalled();
  await user.type(screen.getByRole("textbox", { name: "Company" }), "Fixed");
  expect(screen.queryByText("Company required")).toBeNull();
});

test("Save and New writes, clears fields and retains the session owner", async () => {
  const { service, navigate } = harness();
  const create = vi.spyOn(service, "create");
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Save and New" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("create"));
  expect((screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement).value).toBe("");
  expect(screen.getByRole("button", { name: "Lead Owner" }).textContent).toContain("Form Author");
  const input = create.mock.calls[0]?.[1];
  expect(input).toMatchObject({ Company: "Synthetic Company", Last_Name: "Synthetic Lead" });
});

test("disables all actions during a write and guards duplicate submit", async () => {
  const { service, navigate } = harness();
  let resolve: ((record: RecordData) => void) | undefined;
  const create = vi.spyOn(service, "create").mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Save" }));
  for (const name of ["Save", "Save and New", "Cancel"])
    expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.submit(screen.getByRole("form", { name: "Create Lead" }));
  expect(create).toHaveBeenCalledTimes(1);
  resolve?.({ id: "new-record", fields: {} });
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("detail:new-record"));
  // Saved: the form stays locked until the record page replaces it.
  for (const name of ["Save", "Save and New", "Cancel"])
    expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
});

test("Cancel returns to supplied origin and never writes", async () => {
  const { service, navigate } = harness();
  const create = vi.spyOn(service, "create");
  await ready();
  await userEvent.setup().click(screen.getByRole("button", { name: "Cancel" }));
  expect(navigate).toHaveBeenCalledWith("origin");
  expect(create).not.toHaveBeenCalled();
});

test("client validation blocks save, shows required messages and focuses Company", async () => {
  const { service, navigate } = harness();
  const create = vi.spyOn(service, "create");
  await ready();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Company cannot be empty.");
  expect(screen.getByText("Last Name cannot be empty.")).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Company" })),
  );
  expect(create).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});

test("opens the first missing required picklist and restores its focus on Escape", async () => {
  harness(undefined, {
    picklists: { Lead_Source: ["Online"] },
    requiredFields: ["Lead_Source"],
  });
  await ready();
  const user = await required();
  const trigger = screen.getByRole("button", { name: "Lead Source" });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("option", { name: "Online" })).toBeTruthy();
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById(`${trigger.id}-error`)?.textContent).toBe(
    "Lead Source cannot be empty.",
  );
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(trigger.textContent).toContain("-None-");
  expect(screen.getByText("Lead Source cannot be empty.")).toBeTruthy();
});

test("opens a missing required prefix choice inside a composite field", async () => {
  harness(undefined, { requiredFields: [names.salutation] });
  await ready();
  const user = await required();
  const trigger = screen.getByRole("button", { name: "Salutation" });
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("listbox", { name: "Salutation choices" });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(document.getElementById("record-form-Salutation-error")?.textContent).toBe(
    "Salutation cannot be empty.",
  );
});

test.each(["picklist", "multiselectpicklist"] as const)(
  "quick create puts focus in the first missing required %s",
  async (dataType) => {
    const ctx = {
      orgId: "quick-create-required",
      orgSlug: "quick-create-required",
      orgName: "Quick Create Test",
      userId: "tester",
      role: "admin" as const,
    };
    const fixture = createFixtureRecordService(ctx);
    const service = createClientRecordService(fixture, { listUsers: async () => [] });
    const metadata = await fixture.getModule("Leads");
    const source = metadata.fields.find((field) => field.apiName === "Lead_Source");
    if (!source) throw new Error("Missing Lead Source");
    const onCreated = vi.fn();
    render(
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <QuickCreateDialog
          module="Leads"
          metadata={{ ...metadata, fields: [{ ...source, dataType, required: true }] }}
          nameField="Last_Name"
          initialName=""
          onCreated={onCreated}
          onCancel={() => {}}
        />
      </ApiProvider>,
    );
    const user = userEvent.setup();
    const trigger = screen.getByRole("button", { name: "Lead Source" });
    await user.click(screen.getByRole("button", { name: "Save" }));
    const name = dataType === "picklist" ? "Lead Source choices" : "Lead Source";
    await screen.findByRole("listbox", { name });
    const dialog = screen.getByRole("dialog", {
      name: dataType === "picklist" ? /Lead Source/ : "Lead Source",
    });
    expect(dialog.contains(document.activeElement)).toBe(true);
    const descriptions = trigger.getAttribute("aria-describedby")?.split(" ") ?? [];
    expect(descriptions.map((id) => document.getElementById(id)?.textContent)).toContain(
      "Lead Source cannot be empty.",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(onCreated).not.toHaveBeenCalled();
  },
);

test("dirty cancel opens unsaved dialog and Stay Here keeps the form", async () => {
  const { navigate } = harness();
  await ready();
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Company" }), "Draft");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.getByRole("alertdialog", { name: "You have not saved your changes." }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Stay Here" }));
  expect(screen.getByRole("heading", { name: "Create Lead" })).toBeTruthy();
  expect(navigate).not.toHaveBeenCalled();
});

test("Yes, Leave Page navigates to cancel origin", async () => {
  const { navigate } = harness();
  await ready();
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Company" }), "Draft");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Yes, Leave Page" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("origin"));
});

test("owner dropdown selection uses opaque user IDs in the create payload", async () => {
  const { service } = harness();
  const create = vi.spyOn(service, "create");
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Lead Owner" }));
  await user.click(screen.getByRole("option", { name: /Other User/ }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(create.mock.calls[0]?.[1]?.[names.owner]).toBe("other-user"));
});

test("owner picker Done updates the form and Cancel restores focus without changing owner", async () => {
  harness(undefined, {
    renderOwnerPicker: ({ selectedId, onDone, onCancel }) => (
      <div role="dialog" aria-label="Select User">
        <span>{selectedId}</span>
        <button type="button" onClick={() => onDone("other-user")}>
          Done
        </button>
        <button type="button" onClick={onCancel}>
          Close picker
        </button>
      </div>
    ),
  });
  await ready();
  const user = userEvent.setup();
  const trigger = screen.getByRole("button", { name: "Open owner picker" });
  await user.click(trigger);
  expect(screen.getByRole("dialog").textContent).toContain("form-author");
  await user.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.getByRole("button", { name: "Lead Owner" }).textContent).toContain("Other User");
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Close picker" }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.getByRole("button", { name: "Lead Owner" }).textContent).toContain("Other User");
});

test("approved owner dialog selects a member and writes its ID", async () => {
  const { service } = harness(undefined, {
    renderOwnerPicker: (props) => (
      <SelectUserDialog
        {...props}
        title="Select User"
        searchLabel="Search Users"
        searchPlaceholder="Search Users"
        selectedUserLabel="Selected User:"
        selectColumnLabel="Select"
        columnUserName="User Name"
        columnAvatarLabel="Avatar"
        columnRole="Role"
        columnEmail="Email"
        columnProfile="Profile"
        cancelLabel="Cancel"
        doneLabel="Done"
      />
    ),
  });
  const create = vi.spyOn(service, "create");
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Open owner picker" }));
  const dialog = within(screen.getByRole("dialog", { name: "Select User" }));
  await user.click(dialog.getByRole("radio", { name: "Other User" }));
  await user.click(dialog.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: /^Save$/ }));
  await waitFor(() => expect(create.mock.calls[0]?.[1]?.[names.owner]).toBe("other-user"));
});

test.each([
  [names.salutation, "Salutation rejected", "button", "Salutation"],
  [names.longitude, "Longitude rejected", "textbox", "Longitude"],
])(
  "composite error %s is visible and focuses its own control",
  async (field, message, role, label) => {
    const { service } = harness();
    vi.spyOn(service, "create").mockRejectedValue(new ValidationError({ [field]: [message] }));
    await ready();
    const user = await required();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(message);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole(role, { name: label })),
    );
  },
);

test("a custom address renders the shared inputs and saves scalar values", async () => {
  const ctx = {
    orgId: "form-custom-address",
    orgSlug: "address",
    orgName: "Address",
    userId: "form-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx);
  const module = "Leads";
  const { revision } = await fixture.getModuleProjection(module);
  await new CustomizationService(ctx, fixtureCustomizationPort(), true).execute(
    module,
    {
      expectedRevision: revision,
      command: {
        type: "field.create",
        placed: true,
        field: {
          apiName: "Depot",
          label: "Depot location",
          dataType: "address",
          readOnly: false,
          required: true,
          unique: false,
          massUpdate: false,
          views: { view: true, create: true, edit: true, quickCreate: false },
        },
      },
    },
    ["field.create"],
  );
  expect(canQuickCreate(await fixture.getModule(module))).toBe(false);
  const service = createClientRecordService(fixture, {
    listUsers: async () => [
      { userId: ctx.userId, name: "Form Author", email: "author@example.test" },
    ],
  });
  const navigate = vi.fn();
  render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        config={{
          module,
          rules: leadsFormRules,
          navigate,
          paths: { detail: (id) => id, create: "create", cancel: "origin" },
        }}
        currentUserId={ctx.userId}
      />
    </ApiProvider>,
  );
  const group = within(await screen.findByRole("group", { name: "Depot location" }));
  const user = await required();
  const country = group.getByRole("button", { name: "Country / Region" });
  const state = group.getByRole("button", { name: "State / Province" });
  await user.click(state);
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.keyboard("{Escape}");
  await user.click(country);
  await user.click(screen.getByRole("option", { name: "Türkiye" }));
  await user.click(state);
  await user.type(screen.getByRole("textbox", { name: "Search" }), "Ankara");
  await user.click(screen.getByRole("option", { name: "Ankara" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(navigate).not.toHaveBeenCalled();
  await user.type(group.getByLabelText("Street Address"), "Market Street");
  await user.type(group.getByLabelText("City"), "Ankara");
  await user.type(group.getByLabelText("Latitude"), "39.92");
  await user.type(group.getByLabelText("Longitude"), "32.85");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
  const [id] = navigate.mock.calls[0] ?? [];
  const record = await fixture.get(module, id);
  expect(record.fields).toMatchObject({
    Depot_Street_Address: "Market Street",
    Depot_City: "Ankara",
    Depot_Country_Region: "Türkiye",
    Depot_State_Province: "Ankara",
    Depot_Coordinates_Latitude: 39.92,
    Depot_Coordinates_Longitude: 32.85,
  });
  const metadata = await fixture.getModule(module);
  const sections = withCustomAddressDetails(
    buildInventoryDetailSections(metadata, record),
    metadata,
    record,
  );
  expect(
    sections.flatMap(({ fields }) => fields).find(({ field }) => field.apiName === "Depot"),
  ).toMatchObject({ value: "Türkiye, Market Street, Ankara, Ankara" });
});

test("country/state show null only without a country, preserve saved inventory values", async () => {
  const record = {
    id: "address-record",
    fields: {
      Company: "Address Company",
      Last_Name: "Address Lead",
      [names.owner]: "form-author",
      [names.country]: "Synthetic Country",
      [names.state]: "Synthetic State",
    },
  };
  harness(record);
  await ready();
  const user = userEvent.setup();
  const country = screen.getByRole("button", { name: "Country / Region" });
  const state = screen.getByRole("button", { name: "State / Province" });
  expect(state.textContent).toContain("Synthetic State");
  await user.click(country);
  expect(screen.getByRole("textbox", { name: "Search" })).toBeTruthy();
  await user.click(screen.getByRole("option", { name: "-None-" }));
  await user.click(state);
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.getByRole("option", { name: "-None-" })).toBeTruthy();
});

test("clearing the country drops the state from a create payload", async () => {
  const { service, navigate } = harness(undefined, {
    picklists: {
      [names.country]: ["Synthetic Country"],
      [names.state]: ["Synthetic State"],
    },
  });
  const create = vi.spyOn(service, "create");
  await ready();
  const user = await required();
  await user.click(screen.getByRole("button", { name: "Country / Region" }));
  await user.click(screen.getByRole("option", { name: "Synthetic Country" }));
  await user.click(screen.getByRole("button", { name: "State / Province" }));
  await user.click(screen.getByRole("option", { name: "Synthetic State" }));
  await user.click(screen.getByRole("button", { name: "Country / Region" }));
  await user.click(screen.getByRole("option", { name: "-None-" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^detail:/)));
  const input = create.mock.calls[0]?.[1];
  expect(input).toHaveProperty(names.country, null);
  expect(input?.[names.state] ?? null).toBeNull();
});

test("clearing the country on an edited record sends the saved state as null", async () => {
  const record = {
    id: "state-record",
    fields: {
      Company: "Address Company",
      Last_Name: "Address Lead",
      [names.owner]: "form-author",
      [names.country]: "Synthetic Country",
      [names.state]: "Synthetic State",
    },
  };
  const { service, navigate } = harness(record, {
    picklists: {
      [names.country]: ["Synthetic Country"],
      [names.state]: ["Synthetic State"],
    },
  });
  const update = vi.spyOn(service, "update").mockResolvedValue(record);
  await ready();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Country / Region" }));
  await user.click(screen.getByRole("option", { name: "-None-" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(`detail:${record.id}`));
  expect(update).toHaveBeenCalledWith(
    "Leads",
    record.id,
    {
      [names.country]: null,
      [names.state]: null,
    },
    { seen: { [names.country]: "Synthetic Country", [names.state]: "Synthetic State" } },
  );
});

test("Clear All clears writable address subfields without clearing identity", async () => {
  harness({
    id: "address-clear",
    fields: {
      Company: "Retained company",
      Last_Name: "Retained lead",
      [names.country]: "Synthetic Country",
      [names.state]: "Synthetic State",
      [names.latitude]: 12,
      [names.longitude]: 34,
    },
  });
  await ready();
  await userEvent.setup().click(screen.getByRole("button", { name: "Clear All" }));
  expect(screen.getByRole("button", { name: "Country / Region" }).textContent).toContain("-None-");
  expect((screen.getByRole("textbox", { name: "Latitude" }) as HTMLInputElement).value).toBe("");
  expect((screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement).value).toBe(
    "Retained company",
  );
});

test("clone shows title, copied fields and enabled action strip", async () => {
  const record = {
    id: "source-lead",
    fields: {
      Company: "Clone Co",
      Last_Name: "Source Name",
      [names.owner]: "other-user",
    },
  };
  harness(record, { formMode: "clone" });
  await ready(/^Clone Lead$/);
  expect((screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement).value).toBe(
    "Clone Co",
  );
  expect((screen.getByRole("textbox", { name: "Last Name" }) as HTMLInputElement).value).toBe(
    "Source Name",
  );
  const cancel = screen.getByRole("button", { name: "Cancel" });
  const saveAndNew = screen.getByRole("button", { name: "Save and New" });
  const save = screen.getByRole("button", { name: "Save" });
  for (const button of [cancel, saveAndNew, save])
    expect((button as HTMLButtonElement).disabled).toBe(false);
  const actions = document.querySelector("[data-record-form-actions]");
  expect(Array.from(actions?.children ?? [])).toEqual([cancel, saveAndNew, save]);
});

test("clone Save creates with edited values", async () => {
  const record = {
    id: "source-lead",
    fields: {
      Company: "Clone Co",
      Last_Name: "Source Name",
      [names.owner]: "form-author",
    },
  };
  const { service, navigate } = harness(record, { formMode: "clone" });
  const create = vi.spyOn(service, "create");
  await ready(/^Clone Lead$/);
  const user = userEvent.setup();
  const lastName = screen.getByRole("textbox", { name: "Last Name" });
  await user.clear(lastName);
  await user.click(lastName);
  await user.paste("Cloned Name");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.stringMatching(/^detail:/)));
  expect(create).toHaveBeenCalledTimes(1);
  expect(create.mock.calls[0]?.[1]).toMatchObject({
    Company: "Clone Co",
    Last_Name: "Cloned Name",
  });
});

test("clone Save and New creates then navigates to empty create", async () => {
  const record = {
    id: "source-lead",
    fields: {
      Company: "Clone Co",
      Last_Name: "Source Name",
      [names.owner]: "form-author",
    },
  };
  const { service, navigate } = harness(record, { formMode: "clone" });
  vi.spyOn(service, "create");
  await ready(/^Clone Lead$/);
  await userEvent.setup().click(screen.getByRole("button", { name: "Save and New" }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith("create"));
  expect((screen.getByRole("textbox", { name: "Company" }) as HTMLInputElement).value).toBe("");
  expect(service.create).toHaveBeenCalledTimes(1);
});

test.each([undefined, { id: "saved-currency", fields: { [names.revenue]: 125 } }])(
  "currency keeps its passive information image without guessing a prefix in create/edit",
  async (record) => {
    harness(record);
    await ready();
    const input = screen.getByRole("textbox", { name: "Annual Revenue" });
    const field = input.closest("[data-form-field]");
    if (!field) throw new Error("Missing currency field");
    const image = within(field as HTMLElement).getByRole("img", { name: "Currency information" });
    expect(image.tagName).toBe("SPAN");
    expect(image.hasAttribute("tabindex")).toBe(false);
    expect(image.hasAttribute("title")).toBe(false);
    expect(within(field as HTMLElement).queryByRole("button")).toBeNull();
    expect(field.querySelector(".record-currency-prefix")).toBeNull();
    expect((input as HTMLInputElement).value).toBe(record ? "125" : "");
  },
);

/**
 * `Date_of_Birth` is the optional date field of an already saved record: the entry mask is typed
 * as `DD.MM.YYYY`, so deleting one character leaves half a day on the screen.
 */
function savedContactWithDateOfBirth() {
  const record = {
    id: "saved-contact",
    fields: { Last_Name: "Saved Contact", Date_of_Birth: "1990-03-15" },
  };
  const { service, navigate } = harness(record, { module: "Contacts", rules: contactsFormRules });
  const update = vi.spyOn(service, "update").mockResolvedValue(record);
  return { update, navigate };
}

function dateOfBirthInput(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "Date of Birth" }) as HTMLInputElement;
}

test("a half-typed date blocks Save with the format message and keeps the stored day", async () => {
  const { update, navigate } = savedContactWithDateOfBirth();
  await ready(/^Edit Contact$/);
  const user = userEvent.setup();
  const date = dateOfBirthInput();
  expect(date.value).toBe("15.03.1990");
  date.setSelectionRange(date.value.length, date.value.length);
  await user.type(date, "{Backspace}");
  expect(date.value).toBe("15.03.199");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Please enter a valid Date of Birth.")).toBeTruthy();
  expect(update).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  expect(dateOfBirthInput().value).toBe("15.03.199");
});

test("completing a half-typed date clears the message and saves the calendar day", async () => {
  const { update } = savedContactWithDateOfBirth();
  await ready(/^Edit Contact$/);
  const user = userEvent.setup();
  const date = dateOfBirthInput();
  date.setSelectionRange(date.value.length, date.value.length);
  await user.type(date, "{Backspace}");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Please enter a valid Date of Birth.");
  await user.type(date, "6");
  expect(screen.queryByText("Please enter a valid Date of Birth.")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith(
      "Contacts",
      "saved-contact",
      {
        Date_of_Birth: "1996-03-15",
      },
      { seen: { Date_of_Birth: "1990-03-15" } },
    ),
  );
});

test("clearing an optional date completely saves null", async () => {
  const { update } = savedContactWithDateOfBirth();
  await ready(/^Edit Contact$/);
  const user = userEvent.setup();
  await user.clear(dateOfBirthInput());
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith(
      "Contacts",
      "saved-contact",
      { Date_of_Birth: null },
      { seen: { Date_of_Birth: "1990-03-15" } },
    ),
  );
});

test("omits sections listed in omittedSections or having no fields", async () => {
  const { service, fixture } = harness(undefined, {
    rules: {
      ...leadsFormRules,
      omittedSections: ["Lead Image", "Empty Section"],
    },
  });
  vi.spyOn(service, "getModule").mockImplementation(async (moduleName) => {
    const meta = await fixture.getModule(moduleName);
    return {
      ...meta,
      layout: [
        ...meta.layout,
        { label: "Lead Image", columnCount: 1, columns: [[]], fields: [] },
        { label: "Empty Section", columnCount: 1, columns: [[]], fields: [] },
      ],
    };
  });
  await ready(/^Create Lead$/);
  expect(screen.queryByText("Lead Image")).toBeNull();
  expect(screen.queryByText("Empty Section")).toBeNull();
});

test("populates initial values using function defaultValues reading metadata", async () => {
  harness(undefined, {
    rules: {
      ...leadsFormRules,
      defaultValues: (meta) => ({
        Designation: `Dynamic Title for ${meta?.singularLabel ?? "Lead"}`,
      }),
    },
  });
  await ready(/^Create Lead$/);
  const input = screen.getByRole("textbox", { name: "Title" }) as HTMLInputElement;
  expect(input.value).toBe("Dynamic Title for Lead");
});

test("activity variant uses the shared card without inventory chrome", async () => {
  harness(undefined, { variant: "activity", inventoryChrome: true });
  await ready();
  expect(screen.queryByRole("button", { name: "Client Script" })).toBeNull();
  expect(screen.queryByText("Create Form Views :")).toBeNull();
  expect(screen.getByRole("button", { name: "Edit Page Layout" })).toBeTruthy();
  const form = screen.getByRole("form", { name: "Create Lead" });
  expect(form.parentElement?.className).toBe("record-form-card");
  const subject = screen.getByRole("textbox", { name: "Last Name" });
  expect(subject.closest("[data-record-form-row]")?.hasAttribute("data-required")).toBe(true);
});

test("default variant retains inventory chrome and the enclosing card", async () => {
  harness(undefined, { inventoryChrome: true });
  await ready();
  expect(screen.getByRole("button", { name: "Client Script" })).toBeTruthy();
  expect(screen.getByText("Create Form Views :")).toBeTruthy();
  expect(screen.getByRole("form", { name: "Create Lead" }).parentElement?.className).toBe(
    "record-form-card",
  );
});

test.each([
  ["Edit Page Layout", "modules/Leads/layouts?edit=1"],
  ["Client Script", "client-script?create=1&module=Leads&page=create"],
  ["Create a custom form page", "canvas/new?kind=form&module=Leads"],
])("%s opens its settings page, which leads back to the form", async (name, path) => {
  const { navigate } = harness(undefined, { inventoryChrome: true });
  await ready();
  await userEvent.click(screen.getByRole("button", { name }));
  await waitFor(() => expect(navigate).toHaveBeenCalledWith(`/crm/form-screen/settings/${path}`));
});

test("a settings page opens over unsaved changes only after the question", async () => {
  const { navigate } = harness(undefined, { inventoryChrome: true });
  await ready();
  const user = userEvent.setup();
  await user.type(screen.getByRole("textbox", { name: "Last Name" }), "Ada");
  await user.click(screen.getByRole("button", { name: "Edit Page Layout" }));
  await user.click(await screen.findByRole("button", { name: "Stay Here" }));
  expect(navigate).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Edit Page Layout" }));
  await user.click(await screen.findByRole("button", { name: "Yes, Leave Page" }));
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith("/crm/form-screen/settings/modules/Leads/layouts?edit=1"),
  );
});

test("the setup controls follow the rights of the profile", async () => {
  const { navigate } = harness(undefined, { inventoryChrome: true }, {
    profile: { kind: "standard" },
    admin: { moduleCustomization: false },
    modules: {},
  } as unknown as ClientPermissions);
  await ready();
  expect(screen.queryByRole("button", { name: "Edit Page Layout" })).toBeNull();
  for (const name of ["Client Script", "Create a custom form page"]) {
    const control = screen.getByRole("button", { name });
    expect(control.dataset.laterModule).toBe("M11");
    await userEvent.click(control);
  }
  expect(navigate).not.toHaveBeenCalled();
});

test("changing the label-side Who type clears the value and retargets the lookup", async () => {
  harness(
    {
      id: "task-1",
      fields: { Who_Id: { module: "Contacts", id: "c-1", name: "Ada Synthetic" } },
    } as unknown as RecordData,
    {
      module: "Tasks",
      variant: "activity",
      rules: tasksFormRules,
      paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
    },
  );
  await ready(/^Edit Task$/);
  const user = userEvent.setup();
  const select = await screen.findByRole("button", { name: /Contact Name module/ });
  expect(select.textContent).toContain("Contact");
  expect(screen.getByDisplayValue("Ada Synthetic")).toBeTruthy();
  await user.click(select);
  await user.click(screen.getByRole("option", { name: "Lead" }));
  expect(screen.queryByDisplayValue("Ada Synthetic")).toBeNull();
  expect(screen.getByRole("button", { name: /Contact Name module/ }).textContent).toContain("Lead");
}, 30_000);

test("updates initial values when createPrefill arrives after initial mount", async () => {
  const ctx = {
    orgId: `form-screen-${++counter}`,
    orgSlug: "form-screen",
    orgName: "Form Screen",
    userId: "form-author",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx, {
    listMemberIds: async () => [ctx.userId, "other-user"],
  });
  const service = createClientRecordService(fixture, {
    listUsers: async () => [
      { userId: ctx.userId, name: "Form Author", email: "author@example.test" },
      { userId: "other-user", name: "Other User", email: "other@example.test" },
    ],
  });
  const config: RecordFormConfig = {
    module: "Deals",
    rules: dealsFormRules,
    paths: { detail: (id) => `detail:${id}`, create: "create", cancel: "origin" },
    navigate: vi.fn(),
  };

  const { rerender } = render(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen config={config} currentUserId={ctx.userId} />
    </ApiProvider>,
  );
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Deal Name" })).toBeTruthy());
  const input = screen.getByRole("textbox", { name: "Account Name" }) as HTMLInputElement;
  expect(input.value).toBe("");

  // createPrefill arrives asynchronously (e.g. from delayed session prefill or query param resolution)
  rerender(
    <ApiProvider orgSlug={ctx.orgSlug} service={service}>
      <RecordFormScreen
        config={{
          ...config,
          createPrefill: {
            Account_Name: { module: "Accounts", id: "500000000000000000", name: "Account 001" },
          },
        }}
        currentUserId={ctx.userId}
      />
    </ApiProvider>,
  );
  await waitFor(() => {
    const updatedInput = screen.getByRole("textbox", { name: "Account Name" }) as HTMLInputElement;
    expect(updatedInput.value).toBe("Account 001");
  });
});

test("quote: picking a deal fills its account and the empty address, never typed text", async () => {
  const { quotesFormRules } = await import("@/modules/quotes/quotes-form-rules");
  const { fixture } = harness(undefined, { module: "Quotes", rules: quotesFormRules });
  const account = await fixture.create("Accounts", {
    Account_Name: "Fill Source Account",
    Billing_Street: "Kordon 1",
    Billing_City: "İzmir",
    Shipping_City: "Manisa",
  });
  await fixture.create("Deals", {
    Deal_Name: "Fill Source Deal",
    Account_Name: { module: "Accounts", id: account.id },
    Stage: "Qualification",
    Closing_Date: "2027-01-05",
  });
  await screen.findByRole("heading", { name: "Create Quote" });
  const user = userEvent.setup();
  // Billing comes first, Shipping second; both groups label their inputs the same.
  const part = (name: string, index: number) =>
    screen.getAllByRole<HTMLInputElement>("textbox", { name })[index];
  const billingCity = () => part("City", 0);
  await user.type(billingCity() as HTMLInputElement, "Typed City");
  await user.type(screen.getByRole("textbox", { name: "Deal Name" }), "Fill Source Deal");
  await user.click(await screen.findByRole("option", { name: "Fill Source Deal" }));
  await waitFor(() =>
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Account Name" }).value).toBe(
      "Fill Source Account",
    ),
  );
  await waitFor(() => expect(part("Street Address", 0)?.value).toBe("Kordon 1"));
  expect(billingCity()?.value).toBe("Typed City");
  expect(part("City", 1)?.value).toBe("Manisa");
}, 30_000);

test("a copy leaves its unique field empty, localizes a taken value and focuses the field", async () => {
  const ctx = {
    orgId: "unique-copy-form",
    orgSlug: "unique-copy",
    orgName: "Copy",
    userId: "copy-owner",
    role: "admin" as const,
  };
  const fixture = createFixtureRecordService(ctx);
  await addTestFields(ctx, "Leads", [
    {
      ...fieldBase,
      apiName: "External_Key",
      label: "Harici Kod",
      dataType: "text",
      unique: true,
      maxLength: 20,
    },
  ]);
  const source = await fixture.create("Leads", {
    Last_Name: "Example",
    Company: "Example",
    External_Key: "taken",
  });
  const service = createClientRecordService(fixture, { listUsers: async () => [] });
  vi.spyOn(service, "create").mockImplementation(async (...args) => {
    try {
      return await fixture.create(...args);
    } catch (error) {
      const { status, body } = encodeError(error, errorLocalizer("tr"));
      throw decodeError(status, body);
    }
  });
  const navigate = vi.fn();
  render(
    <LanguageProvider language="tr">
      <FormatProvider format={DOTTED_DAY_FIRST_FORMAT}>
        <ApiProvider orgSlug={ctx.orgSlug} service={service}>
          <RecordFormScreen
            config={{
              module: "Leads",
              rules: leadsFormRules,
              navigate,
              paths: { detail: (id) => id, create: "create", cancel: "origin" },
            }}
            currentUserId={ctx.userId}
            cloneSourceId={source.id}
          />
        </ApiProvider>
      </FormatProvider>
    </LanguageProvider>,
  );

  const code = await screen.findByRole("textbox", { name: "Harici Kod" });
  expect((code as HTMLInputElement).value).toBe("");
  fireEvent.change(code, { target: { value: "taken" } });
  const save = screen.getByRole("button", { name: "Kaydet" });
  await userEvent.click(save);
  await screen.findByText("Harici Kod: Bu değer zaten kullanılıyor.");
  expect(screen.getByText("Bu değer zaten kullanılıyor.")).toBeDefined();
  expect(code.getAttribute("aria-invalid")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(code));
  expect(navigate).not.toHaveBeenCalled();

  fireEvent.change(code, { target: { value: "free" } });
  const amount = screen.getByRole("textbox", { name: "Yıllık Gelir" });
  fireEvent.change(amount, { target: { value: "999999999999999999999999,99" } });
  await userEvent.click(save);
  expect(
    await screen.findByText("Bu sayı çok büyük ve hassasiyeti korunarak kaydedilemiyor."),
  ).toBeDefined();
  await waitFor(() => expect(document.activeElement).toBe(amount));
  expect(service.create).toHaveBeenCalledTimes(1);
});
