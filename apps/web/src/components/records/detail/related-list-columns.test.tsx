import { randomUUID } from "node:crypto";
import { buildAccessSnapshot, standardPermissions, toClientPermissions } from "@crm/core/access";
import {
  type CustomizationCommand,
  CustomizationService,
  InMemoryCustomizationAdapter,
  InMemorySchemaCoordinator,
} from "@crm/core/customization";
import type { FieldDefinition, RecordData } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureMetadataBaselines } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { buildCardRows } from "@/components/records/board/module-board";
import { CellValue } from "@/components/records/list/cell-value";
import { PermissionsProvider } from "@/lib/access";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { useModule } from "@/lib/api/client/hooks";
import { ApiProvider } from "@/lib/api/client/provider";
import { decodeField, encodeField } from "@/lib/api/wire/codec";
import { operations } from "@/lib/api/wire/operations";
import { MadeModulesProvider } from "@/lib/made-modules-context";
import { moduleEntry } from "@/modules/directory";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { standardRelatedListModule } from "@/modules/related-list-catalogue";
import { standardLists } from "@/modules/standard-lists";
import { render } from "@/test/render";
import { useCustomRelatedLists } from "./custom-related-lists";
import { FieldValueView } from "./field-value";
import { RelatedListCard } from "./related-list-card";
import { lookupRelatedColumns } from "./related-list-columns";

const optionLabels = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/metadata-adapter", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/i18n/metadata-adapter")>();
  return {
    ...original,
    useMetadataDisplayAdapter: () => {
      const adapter = original.useMetadataDisplayAdapter();
      const labels: typeof adapter.getFieldLabel = (module, field) => {
        if (typeof field !== "string" && field.apiName === "Projected_Total") optionLabels();
        return adapter.getFieldLabel(module, field);
      };
      return { ...adapter, getFieldLabel: labels };
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  optionLabels.mockClear();
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing related list fixture");
  return value;
}

const screenDefinition = required(resolveModuleScreenByApiName("Accounts"));
const definition = required(standardLists("Accounts").find(({ id }) => id === "contacts"));
const title = "Show List Customization Popover";
const headers = () =>
  screen.getAllByRole("columnheader", { hidden: true }).map((header) => header.textContent);

function Harness({ record }: { record: RecordData }) {
  const parent = useModule("Accounts");
  const [custom] = useCustomRelatedLists("related-columns", screenDefinition, record);
  return (
    <RelatedListCard
      definition={custom ?? definition}
      context={{
        orgSlug: "related-columns",
        parentMetadata: parent.data,
        module: "Accounts",
        record,
        recordPath: (_, id) => `/records/${id}`,
      }}
    />
  );
}

async function show({
  canCustomize = true,
  lookup = false,
  retired = false,
  nameOnly = false,
  hidden = [],
  more = [],
}: {
  canCustomize?: boolean;
  lookup?: boolean;
  retired?: boolean;
  nameOnly?: boolean;
  hidden?: string[];
  /** Last names of further contacts. */
  more?: string[];
} = {}) {
  const ctx = {
    orgId: randomUUID(),
    orgSlug: "related-columns",
    orgName: "Columns",
    userId: "user",
    role: "admin" as const,
  };
  const metadata = new InMemoryCustomizationAdapter(fixtureMetadataBaselines());
  const schema = new InMemorySchemaCoordinator(metadata);
  const records = createFixtureRecordService(ctx, { schema });
  const customization = new CustomizationService(
    ctx,
    metadata,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      standardModule: standardRelatedListModule,
      nameField: (module) => moduleEntry(module)?.list.linkField,
    },
  );
  const add: CustomizationCommand = {
    type: "field.create",
    field: {
      apiName: "Projected_Total",
      label: "Projected Total",
      dataType: "double",
      required: false,
      readOnly: true,
      unique: false,
      massUpdate: false,
      decimalPlaces: 2,
      views: { view: true, create: false, edit: false, quickCreate: false },
      formula: { expression: "81250", blank: "zero" },
    },
  };
  async function execute(module: string, command: CustomizationCommand) {
    const { revision } = await records.getModuleProjection(module);
    return customization.execute(module, { expectedRevision: revision, command }, [command.type]);
  }
  await execute("Contacts", add);
  if (lookup) {
    await execute("Contacts", {
      type: "field.create",
      field: {
        ...add.field,
        apiName: "Related_Group",
        label: "Related Group",
        dataType: "lookup",
        formula: undefined,
        decimalPlaces: undefined,
        readOnly: false,
        lookup: { module: "Accounts" },
        views: { view: true, create: true, edit: true, quickCreate: false },
      },
    });
  }
  if (retired) {
    await execute("Accounts", {
      type: "relatedList.columns",
      listId: "contacts",
      module: "Contacts",
      fields: ["Full_Name", "Projected_Total", "Email"],
    });
    const fieldId = (await records.getModuleProjection("Contacts")).fields.find(
      ({ apiName }) => apiName === "Projected_Total",
    )?.id;
    if (!fieldId) throw new Error("Missing formula");
    await execute("Contacts", { type: "field.retire", fieldId });
  }
  if (nameOnly)
    await execute("Accounts", {
      type: "relatedList.columns",
      listId: "contacts",
      module: "Contacts",
      fields: ["Full_Name"],
    });
  const parent = await records.create("Accounts", { Account_Name: "Example" });
  const ref = { module: "Accounts", id: parent.id };
  const child = await records.create("Contacts", {
    Last_Name: "Sample",
    Account_Name: ref,
    Email: "sample@example.test",
    ...(lookup ? { Related_Group: ref } : {}),
  });
  for (const Last_Name of more) await records.create("Contacts", { Last_Name, Account_Name: ref });
  const fetch = vi.fn(async (path: string, init: RequestInit) => {
    const url = new URL(path, "https://example.test");
    const result = await operations.patchLayout.run(
      {
        records,
        members: async () => [],
        customization: () => customization,
      },
      { query: Object.fromEntries(url.searchParams), body: JSON.parse(String(init.body)) },
    );
    return Response.json(result.body, { status: result.status });
  });
  vi.stubGlobal("fetch", fetch);
  const snapshot = buildAccessSnapshot({
    orgId: ctx.orgId,
    userId: ctx.userId,
    version: 1,
    groupMembers: [],
    defaults: [],
    rules: [],
    fieldRows: hidden.map((field) => ({ module: "Contacts", field, access: "hidden" })),
    profile: {
      id: "profile",
      kind: canCustomize ? "administrator" : "standard",
      permissions: standardPermissions(),
    },
    roles: [{ id: "role", name: "Role", parentRoleId: null, shareWithPeers: false }],
    members: [{ userId: ctx.userId, roleId: "role", profileId: "profile" }],
  });
  const permissions = toClientPermissions(snapshot, ["Accounts", "Contacts"]);
  const reader = hidden.length
    ? createFixtureRecordService(ctx, { schema, access: async () => snapshot })
    : records;
  const service = createClientRecordService(reader, { listUsers: async () => [] });
  render(
    <ApiProvider
      orgSlug={ctx.orgSlug}
      service={{ ...service, getModule: reader.getModuleProjection }}
    >
      <PermissionsProvider permissions={permissions}>
        <MadeModulesProvider modules={[]} lookups={metadata.customLookups(ctx.orgId)}>
          <Harness record={parent} />
        </MadeModulesProvider>
      </PermissionsProvider>
    </ApiProvider>,
  );
  if (hidden.length) await screen.findByRole("table");
  else await screen.findByRole("link", { name: more.at(-1) ?? "Sample" });
  return { fetch, records, child, execute };
}

it("opens with search focused, orders shown fields first and saves the new field to the end", async () => {
  const { fetch, records } = await show();
  const user = userEvent.setup();
  const trigger = screen.getByRole("button", { name: title });
  const before = headers();
  await user.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "Related List Columns" });
  const inside = within(dialog);
  expect(inside.getAllByRole("button")).toEqual([
    inside.getByRole("button", { name: "Save" }),
    inside.getByRole("button", { name: "Cancel" }),
  ]);
  const search = inside.getByPlaceholderText("Search");
  expect(document.activeElement).toBe(search);
  const name = inside.getByRole("checkbox", { name: "Full Name" });
  expect(name).toHaveProperty("checked", true);
  expect(name).toHaveProperty("disabled", true);
  expect(inside.getByText("*")).toBeTruthy();
  expect(inside.getAllByRole("checkbox").slice(0, 6)).toEqual(
    ["Full Name", "Email", "Phone", "Mobile", "Fax", "Contact Owner"].map((name) =>
      inside.getByRole("checkbox", { name }),
    ),
  );

  await user.type(search, "projected");
  expect(inside.getAllByRole("checkbox")).toHaveLength(1);
  await user.click(inside.getByRole("checkbox", { name: "Projected Total" }));
  expect(headers()).toEqual(before);
  await user.click(inside.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(headers()).toEqual([...before, "Projected Total"]));
  expect(screen.getByText("81,250")).toBeTruthy();
  expect(
    (await records.getModuleProjection("Accounts")).relatedListColumns?.contacts?.fields.at(-1),
  ).toBe("Projected_Total");
  expect(fetch).toHaveBeenCalledOnce();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it("waits until the chooser opens to translate columns that are not shown", async () => {
  await show();
  expect(optionLabels).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole("button", { name: title }));
  expect(await screen.findByRole("checkbox", { name: "Projected Total" })).toBeDefined();
  expect(optionLabels).toHaveBeenCalled();
});

it("uses readable default columns when the only saved column is hidden", async () => {
  await show({ nameOnly: true, canCustomize: false, hidden: ["Full_Name"] });
  expect(headers()).toContain("Email");
  expect(screen.getByText("sample@example.test")).toBeDefined();
  expect(screen.queryByText("Sample")).toBeNull();
});

it("links the record by ID when all saved and default columns are hidden", async () => {
  const { child } = await show({
    nameOnly: true,
    canCustomize: false,
    hidden: ["Full_Name", "Email", "Phone", "Mobile", "Fax", "Owner"],
  });
  expect(screen.getByRole("link", { name: child.id }).getAttribute("href")).toBe(
    `/records/${child.id}`,
  );
  expect(screen.queryByText("Sample")).toBeNull();
});

it("discards a draft on Escape or Cancel and restores focus", async () => {
  const { fetch } = await show();
  const user = userEvent.setup();
  const trigger = screen.getByRole("button", { name: title });
  const before = headers();
  for (const close of ["Escape", "Cancel"]) {
    await user.click(trigger);
    const dialog = within(await screen.findByRole("dialog", { name: "Related List Columns" }));
    const email = dialog.getByRole("checkbox", { name: "Email" });
    expect(email).toHaveProperty("checked", true);
    await user.click(email);
    if (close === "Escape") await user.keyboard("{Escape}");
    else await user.click(dialog.getByRole("button", { name: close }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(headers()).toEqual(before);
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("does not offer column customization without the layout right", async () => {
  await show({ canCustomize: false });
  expect(screen.queryByRole("button", { name: title })).toBeNull();
  expect(headers()).toContain("Email");
});

it("renders the listed module's default view columns for an added lookup", async () => {
  await show({ lookup: true });
  expect(headers()).toEqual(["Full Name", "Account Name", "Email", "Phone", "Contact Owner"]);
});

it("leaves a retired saved field out of both the table and the chooser", async () => {
  await show({ retired: true });
  expect(headers()).toEqual(["Contact Name", "Email"]);
  await userEvent.setup().click(screen.getByRole("button", { name: title }));
  const dialog = within(await screen.findByRole("dialog", { name: "Related List Columns" }));
  expect(dialog.queryByRole("checkbox", { name: "Projected Total" })).toBeNull();
});

it("carries formula metadata through the wire into list, detail and board values", async () => {
  const { records, child } = await show();
  const metadata = await records.getModuleProjection("Contacts");
  const field = decodeField(
    encodeField(required(metadata.fields.find(({ apiName }) => apiName === "Projected_Total"))),
  );
  const record = await records.get("Contacts", child.id);
  const value = record.fields[field.apiName] ?? null;
  const format = { locale: "en-US", timeZone: "UTC" };
  render(
    <>
      <CellValue field={field} value={value} format={format} />
      <FieldValueView field={field} value={value} format={format} />
    </>,
  );
  expect(screen.getAllByText("81,250")).toHaveLength(2);
  const card = buildCardRows(record, [field.apiName], new Map([[field.apiName, field]]), {
    linkField: "Full_Name",
    href: "/record",
    ownerNames: {},
    format,
    orgSlug: "related-columns",
  });
  expect(card).toEqual([{ fieldKey: field.apiName, text: "81,250" }]);
});

it("uses the visible default-view order for lookup lists and falls back when only the name remains", () => {
  const active = new Map(
    ["Name", "Link", "Modified_Time", "Owner", "Quantity", "Status", "Code", "Description"].map(
      (apiName) => [apiName, { apiName } as FieldDefinition],
    ),
  );
  expect(
    lookupRelatedColumns(
      "Name",
      [
        "Link",
        "Quantity",
        "Retired",
        "Modified_Time",
        "Owner",
        "Status",
        "Name",
        "Code",
        "Description",
      ],
      "Link",
      active,
    ),
  ).toEqual(["Name", "Quantity", "Owner", "Status", "Code"]);
  expect(
    lookupRelatedColumns("Name", ["Link", "Name", "Retired", "Modified_Time"], "Link", active),
  ).toEqual(["Name", "Owner", "Modified_Time"]);
});

const LETTERS = ["C", "K", "A", "L", "F", "B", "H", "D", "J", "E", "G"];
const shown = () =>
  screen
    .getAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/records/"))
    .map((link) => link.textContent);
async function chooseOrder(column: string, item: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: `${column} column options` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

it("sorts all rows of a list by a column, not only the page, and saves that for everybody", async () => {
  const { fetch, records } = await show({ more: LETTERS });
  const user = userEvent.setup();
  const before = shown();
  expect(before).toHaveLength(10);
  expect(headers()[0]).toBe("Contact Name");
  await user.click(screen.getByRole("button", { name: "Contact Name column options" }));
  const items = () => screen.getAllByRole("menuitem").map((item) => item.textContent);
  await waitFor(() => expect(items()).toEqual(["Asc", "Desc"]));
  await user.click(screen.getByRole("menuitem", { name: "Asc" }));
  await waitFor(() => expect(shown()).toEqual([..."ABCDEFGHJK"]));
  expect(headers()[0]).toBe("Contact Name*");
  expect(screen.getByRole("columnheader", { name: "Contact Name" }).getAttribute("aria-sort")).toBe(
    "ascending",
  );
  await user.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(shown()).toEqual(["L", "Sample"]));
  expect(screen.getByText("11 - 12")).toBeTruthy();
  const saved = async () => (await records.getModuleProjection("Accounts")).relatedListSorts;
  await waitFor(async () =>
    expect(await saved()).toEqual({
      contacts: { module: "Contacts", field: "Full_Name", order: "asc" },
    }),
  );
  expect(fetch).toHaveBeenCalledOnce();

  // Another order starts at the first page again.
  await user.click(screen.getByRole("button", { name: "Contact Name column options" }));
  await waitFor(() => expect(items()).toEqual(["Desc", "Remove sort"]));
  await user.click(screen.getByRole("menuitem", { name: "Desc" }));
  await waitFor(() => expect(shown().slice(0, 3)).toEqual(["Sample", "L", "K"]));
  await chooseOrder("Contact Name", "Remove sort");
  await waitFor(() => expect(shown()).toEqual(before));
  expect(headers()[0]).toBe("Contact Name");
  await waitFor(async () => expect(await saved()).toEqual({}));
});

it("sorts for the moment only without the layout right", async () => {
  const { fetch, records } = await show({ canCustomize: false, more: LETTERS });
  await chooseOrder("Contact Name", "Asc");
  await waitFor(() => expect(shown()[0]).toBe("A"));
  expect(fetch).not.toHaveBeenCalled();
  expect((await records.getModuleProjection("Accounts")).relatedListSorts).toBeUndefined();
});

it("saves an order although somebody else changed the page meanwhile", async () => {
  const { fetch, records, execute } = await show({ more: LETTERS });
  await execute("Accounts", {
    type: "relatedList.columns",
    listId: "contacts",
    module: "Contacts",
    fields: ["Full_Name", "Phone"],
  });
  fetch.mockImplementationOnce(async () =>
    Response.json({ code: "SCHEMA_REVISION_MISMATCH" }, { status: 409 }),
  );
  await chooseOrder("Contact Name", "Asc");
  await waitFor(async () =>
    expect(await records.getModuleProjection("Accounts")).toMatchObject({
      relatedListColumns: { contacts: { fields: ["Full_Name", "Phone"] } },
      relatedListSorts: { contacts: { field: "Full_Name", order: "asc" } },
    }),
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("goes back to the saved order and says so when the choice cannot be saved", async () => {
  const { fetch } = await show({ more: LETTERS });
  const before = shown();
  fetch.mockImplementationOnce(async () => Response.json({}, { status: 500 }));
  await chooseOrder("Contact Name", "Asc");
  expect(await screen.findByRole("alert")).toBeTruthy();
  await waitFor(() => expect(shown()).toEqual(before));
  expect(headers()[0]).toBe("Contact Name");
});
