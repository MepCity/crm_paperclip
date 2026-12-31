import { randomUUID } from "node:crypto";
import {
  CustomizationService,
  type LayoutDefinition,
  type LayoutRuleDefinition,
  schemaRevision,
} from "@crm/core/customization";
import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import { addressPartsAmong, type RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { addressSubfieldApiNames } from "@/lib/records/composite-address";
import { ModuleFormClient } from "@/modules/module-form-client";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { render } from "@/test/render";
import { addressRulesList } from "./form-model";
import { QuickCreateDialog } from "./quick-create-dialog";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
/** What the scripts of the page have put away. */
const scripted = vi.hoisted(() => ({ hidden: [] as string[], locked: [] as string[] }));
vi.mock("@/modules/client-code/use-form-scripts", async (original) => {
  const { useFormScripts, ...rest } =
    await original<typeof import("@/modules/client-code/use-form-scripts")>();
  return {
    ...rest,
    useFormScripts: (options: Parameters<typeof useFormScripts>[0]) => ({
      ...useFormScripts(options),
      ...{ hidden: new Set(scripted.hidden), locked: new Set(scripted.locked) },
    }),
  };
});
afterEach(() => {
  cleanup();
  Object.assign(scripted, { hidden: [], locked: [] });
});

type Section = LayoutDefinition["sections"][number] & { columns: string[][]; fields: string[] };

const rated = (value: string) => ({ field: "field:Rating", comparator: "equal", value }) as const;

/** An organization whose administrator saved a changed layout through the service. */
async function saved(
  module: string,
  change: (sections: Section[]) => void,
  added?: Partial<NewField> & { apiName: string },
  ...conditions: Partial<LayoutRuleDefinition["conditions"][number]>[]
) {
  const ctx = {
    ...{ orgId: randomUUID(), orgSlug: "saved-layout", orgName: "Saved layout" },
    ...{ userId: "admin", role: "admin" as const },
  };
  const records = createFixtureRecordService(ctx);
  await records.getModule(module);
  if (added)
    await addTestFields(ctx, module, [
      { ...fieldBase, dataType: "text", label: added.apiName, ...added } as NewField,
    ]);
  const port = fixtureCustomizationPort();
  const current = port.readEffectiveSync(ctx.orgId, module);
  const layout = structuredClone(current.layouts[0]) as LayoutDefinition & { sections: Section[] };
  change(layout.sections);
  await new CustomizationService(ctx, port, true).execute(
    module,
    {
      expectedRevision: schemaRevision(current),
      command: { type: "layout.save", layout, create: [], patch: [], retire: [] },
    },
    ["layout.save"],
  );
  // Met by the accounts of one rating only, unless a condition says otherwise.
  if (conditions.length)
    await new CustomizationService(ctx, port, true).execute(
      module,
      {
        expectedRevision: schemaRevision(port.readEffectiveSync(ctx.orgId, module)),
        command: {
          type: "layoutRule.save",
          rule: {
            ...{ name: "Acquired", description: "", primaryField: "field:Rating", active: true },
            conditions: conditions.map((condition) => ({
              criteria: rated("Acquired"),
              ...{ showFields: [], showSections: [], requireFields: [], ...condition },
            })),
          },
        },
      },
      ["layoutRule.save"],
    );
  return createClientRecordService(records, {
    listUsers: async () => [{ userId: "admin", name: "Admin", email: "admin@example.test" }],
  });
}

const move = (sections: Section[], field: string, to: string, column: number, at: number) => {
  for (const section of sections) {
    section.fields = section.fields.filter((id) => id !== field);
    section.columns = section.columns.map((ids) => ids.filter((id) => id !== field));
  }
  const target = sections.find(({ label }) => label === to);
  if (!target) throw new Error(`No section ${to}`);
  target.fields.push(field);
  target.columns[column]?.splice(at, 0, field);
};

async function form(
  service: Awaited<ReturnType<typeof saved>>,
  module: string,
  recordId?: string,
): Promise<string[]> {
  const definition = resolveModuleScreenByApiName(module);
  if (!definition) throw new Error("No screen");
  cleanup();
  render(
    <ApiProvider orgSlug="saved-layout" service={service}>
      <ModuleFormClient
        orgSlug="saved-layout"
        definition={definition}
        currentUserId="admin"
        recordId={recordId}
      />
    </ApiProvider>,
  );
  await waitFor(() => expect(document.querySelector("[data-form-field]")).toBeTruthy());
  return [...document.querySelectorAll<HTMLElement>("[data-form-field]")].map(
    ({ dataset }) => dataset.formField ?? "",
  );
}

const both = async (
  service: Awaited<ReturnType<typeof saved>>,
  module: string,
  input: RecordInput,
) => {
  const { id } = await service.create(module, input);
  return [await form(service, module), await form(service, module, id)];
};

test("a required field that stands among the address fields is drawn there, once", async () => {
  const service = await saved("Accounts", (sections) =>
    move(sections, "field:Account_Name", "Address Information", 0, 0),
  );
  for (const names of await both(service, "Accounts", { Account_Name: "Example" })) {
    expect(names.filter((name) => name === "Account_Name")).toHaveLength(1);
    expect(names.indexOf("Account_Name")).toBeLessThan(names.indexOf("Billing_Street"));
    expect(names.filter((name) => name === "Billing_Street")).toHaveLength(1);
    expect(names.filter((name) => name === "Shipping_City")).toHaveLength(1);
  }
  expect(screen.getByRole("textbox", { name: /Account Name/ })).toBeTruthy();
});

test.each([
  ["Leads", "single"],
  ["Contacts", "dual"],
  ["Accounts", "dual"],
  ["Quotes", "dual"],
  ["Sales_Orders", "dual"],
  ["Purchase_Orders", "dual"],
  ["Invoices", "dual"],
  ["Vendors", "single"],
])("the addresses of %s stay one block while nothing stands between them", async (module, kind) => {
  await form(await saved(module, () => {}), module);
  const blocks = [...document.querySelectorAll<HTMLElement>("[data-record-form-address-groups]")];
  expect(blocks.map(({ dataset }) => dataset.recordFormAddressGroups)).toEqual([kind]);
});

test("the task form follows an arranged layout, also with an added field in between", async () => {
  const service = await saved(
    "Tasks",
    (sections) => {
      const section = sections.find(({ label }) => label === "Task Information");
      const added = section?.fields.find((id) => !id.startsWith("field:"));
      if (!added) throw new Error("No added field");
      move(sections, added, "Task Information", 0, 1);
    },
    { apiName: "Reason" },
  );
  const { layout } = await service.getModule("Tasks");
  const wanted = layout.find(({ label }) => label === "Task Information")?.columns.flat() ?? [];
  for (const names of await both(service, "Tasks", { Subject: "Call" })) {
    const drawn = names.filter((name) => wanted.includes(name));
    expect(drawn[1]).toBe("Reason");
    expect(drawn).toEqual(wanted.filter((name) => drawn.includes(name)));
  }
});

const ADDRESSES = "Address Information";
const ownAddress: Partial<NewField> & { apiName: string } = {
  ...{ apiName: "Site", dataType: "address", massUpdate: false },
  views: { ...fieldBase.views, quickCreate: false },
};
const placeOwn = (sections: Section[]) => {
  const own = sections.flatMap(({ fields }) => fields).find((id) => !id.startsWith("field:"));
  if (own) {
    move(sections, own, ADDRESSES, 0, 0);
  }
};
const sections = [
  ["only addresses", () => {}, undefined],
  ["another field", (s: Section[]) => move(s, "field:Account_Site", ADDRESSES, 0, 0), undefined],
  ["an own address", placeOwn, ownAddress],
] as const;

describe.each(sections)("a layout rule over a section with %s", (_kind, change, added) => {
  /** The billing fields and the required ones, for a record that misses the rule and one that meets it. */
  const drawn = async (rule: NonNullable<Parameters<typeof saved>[3]>) => {
    const service = await saved("Accounts", change, added, rule);
    const seen: { billing: string[]; shipping: boolean; required: boolean }[] = [];
    for (const Rating of ["Active", "Acquired"]) {
      const { id } = await service.create("Accounts", {
        ...{ Account_Name: "Example", Rating, Billing_City: "Sample" },
      });
      const names = await form(service, "Accounts", id);
      seen.push({
        billing: names.filter((name) => name.startsWith("Billing_")),
        shipping: names.includes("Shipping_City"),
        required: Boolean(
          document.querySelector('[data-form-field="Billing_City"] [aria-required="true"]'),
        ),
      });
    }
    return seen as [(typeof seen)[number], (typeof seen)[number]];
  };

  test("hides and shows a whole address", async () => {
    const [missed, met] = await drawn({ showFields: ["field:Billing_Address"] });
    expect(missed).toMatchObject({ billing: [], shipping: true });
    expect(met.billing).toContain("Billing_City");
    expect(met.billing).toHaveLength(new Set(met.billing).size);
  });

  const copyMenu = () => screen.queryByRole("button", { name: "Copy Address" });
  const type = (name: string, value: string) => {
    const input = document.querySelector(`[data-form-field="${name}"] input`);
    if (!input) throw new Error(`No input for ${name}`);
    fireEvent.change(input, { target: { value } });
  };
  /** The form of a stored account that no condition about "Acquired" is met for. */
  const opened = async (...conditions: NonNullable<Parameters<typeof saved>[3]>[]) => {
    const service = await saved("Accounts", change, added, ...conditions);
    const { id } = await service.create("Accounts", {
      ...{ Account_Name: "Example", Rating: "Active" },
      ...{ Billing_City: "Sample", Billing_Street: "First", Shipping_City: "Harbour" },
    });
    const update = vi.spyOn(service, "update");
    await form(service, "Accounts", id);
    return { service, id, update };
  };
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

  test("neither copies a hidden address nor writes over it", async () => {
    const { service, id, update } = await opened({ showFields: ["field:Billing_Address"] });
    expect(copyMenu()).toBeNull();
    type("Shipping_City", "Bay");
    save();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[2]).toEqual({ Shipping_City: "Bay" });
    expect((await service.get("Accounts", id)).fields).toMatchObject({
      ...{ Billing_City: "Sample", Billing_Street: "First" },
    });
  });

  test.each([
    ["Billing Address → Shipping Address", { Shipping_City: "Harbour", Shipping_Street: "First" }],
    ["Shipping Address → Billing Address", { Billing_City: "Sample", Billing_Street: null }],
  ])("leaves a hidden part out of the copy %s", async (item, kept) => {
    const { service, id, update } = await opened({ showFields: ["field:Billing_City"] });
    await userEvent.click(copyMenu() as HTMLElement);
    await userEvent.click(await screen.findByRole("menuitem", { name: item }));
    save();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect((await service.get("Accounts", id)).fields).toMatchObject(kept);
  });

  test("asks nothing about a part of a hidden address", async () => {
    const hides = { showFields: ["field:Billing_Address"] };
    const asks = { criteria: rated("Active"), requireFields: ["field:Billing_State"] };
    const { update } = await opened(hides, asks);
    type("Phone", "0212");
    save();
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[2]).toEqual({ Phone: "0212" });
  });

  test("hides and shows one part, and requires one", async () => {
    const [missed, met] = await drawn({ showFields: ["field:Billing_City"] });
    expect(missed.billing).toEqual(met.billing.filter((name) => name !== "Billing_City"));
    expect(met.billing).toContain("Billing_City");
    const needed = await drawn({ requireFields: ["field:Billing_City"] });
    expect(needed.map(({ required }) => required)).toEqual([false, true]);
  });

  test("hides and shows the section", async () => {
    const [missed, met] = await drawn({ showSections: ["Accounts:section:2"] });
    expect(missed).toMatchObject({ billing: [], shipping: false });
    expect(met).toMatchObject({ billing: expect.arrayContaining(["Billing_City"]) });
  });
});

test("a part that is read only stays so beside another field", async () => {
  const service = await saved("Accounts", sections[1][1]);
  const metadata = await service.getModule("Accounts");
  vi.spyOn(service, "getModule").mockResolvedValue({
    ...metadata,
    fields: metadata.fields.map((field) =>
      field.apiName === "Billing_City" ? { ...field, readOnly: true } : field,
    ),
  });
  const { id } = await service.create("Accounts", { Account_Name: "Example" });
  await form(service, "Accounts", id);
  expect([open("Billing_City"), open("Shipping_City")]).toEqual([0, 1]);
});

test("a short form asks nothing about a part of a hidden address", async () => {
  const service = await saved(
    ...(["Accounts", () => {}, undefined] as const),
    { criteria: rated("Acquired"), showFields: ["field:Billing_Address"] },
    {
      criteria: { ...rated("Acquired"), comparator: "not_equal" },
      requireFields: ["field:Billing_City", "field:Phone"],
    },
  );
  render(
    <ApiProvider orgSlug="saved-layout" service={service}>
      <QuickCreateDialog
        module="Accounts"
        metadata={await service.getModule("Accounts")}
        nameField="Account_Name"
        initialName="Example"
        onCreated={() => {}}
        onCancel={() => {}}
      />
    </ApiProvider>,
  );
  expect(await screen.findByRole("textbox", { name: /Phone/ })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: /City/ })).toBeNull();
});

const open = (name: string) =>
  document.querySelectorAll(`[data-form-field="${name}"] input:not([readonly]):not(:disabled)`)
    .length;

describe.each(sections)("a script over a section with %s", (_kind, change, added) => {
  test("hides an address with its parts", async () => {
    const service = await saved("Accounts", change, added);
    scripted.hidden = ["Billing_Address"];
    const names = await form(service, "Accounts");
    expect(names.filter((name) => name.startsWith("Billing_"))).toEqual([]);
    expect(names).toContain("Shipping_City");
    expect(screen.queryByRole("button", { name: "Copy Address" })).toBeNull();
  });

  test("locks an address with its parts, also for clearing and copying", async () => {
    const service = await saved("Accounts", change, added);
    const { id } = await service.create("Accounts", {
      ...{ Account_Name: "Example", Billing_City: "Sample", Shipping_City: "Harbour" },
    });
    const update = vi.spyOn(service, "update");
    scripted.locked = ["Billing_Address"];
    await form(service, "Accounts", id);
    expect([open("Billing_City"), open("Shipping_City")]).toEqual([0, 1]);
    await userEvent.click(screen.getByRole("button", { name: "Copy Address" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Shipping Address → Billing Address" }),
    );
    for (const clear of screen.getAllByRole("button", { name: "Clear All" }))
      await userEvent.click(clear);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]?.[2]).toEqual({ Shipping_City: null });
  });
});

test("a copied address keeps its parts apart when one stands in another section", async () => {
  const service = await saved("Accounts", (all) =>
    move(all, "field:Billing_Street", "Account Information", 0, 1),
  );
  const { id } = await service.create("Accounts", {
    ...{ Account_Name: "Example", Billing_City: "Sample", Shipping_Street: "First" },
  });
  const update = vi.spyOn(service, "update");
  await form(service, "Accounts", id);
  await userEvent.click(screen.getByRole("button", { name: "Copy Address" }));
  await userEvent.click(
    await screen.findByRole("menuitem", { name: "Billing Address → Shipping Address" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0]?.[2]).toEqual({ Shipping_City: "Sample" });
});

test("copies latitude and longitude together or not at all", async () => {
  const service = await saved("Accounts", () => {}, undefined, {
    showFields: ["field:Billing_Latitude"],
  });
  const { id } = await service.create("Accounts", {
    ...{ Account_Name: "Example", Billing_City: "Sample" },
    ...{ Billing_Latitude: 12, Billing_Longitude: 13 },
    ...{ Shipping_Latitude: 21, Shipping_Longitude: 22 },
  });
  const update = vi.spyOn(service, "update");
  await form(service, "Accounts", id);
  await userEvent.click(screen.getByRole("button", { name: "Copy Address" }));
  await userEvent.click(
    await screen.findByRole("menuitem", { name: "Billing Address → Shipping Address" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0]?.[2]).toEqual({ Shipping_City: "Sample" });
});

test.each([
  ["Billing_State", "Billing_Country"],
  ["Billing_Longitude", "Billing_Latitude"],
])("a hidden address leaves a needed %s with what it is entered with", async (part, other) => {
  const service = await saved("Accounts", () => {}, undefined, {
    showFields: ["field:Billing_Address"],
  });
  const metadata = await service.getModule("Accounts");
  vi.spyOn(service, "getModule").mockResolvedValue({
    ...metadata,
    fields: metadata.fields.map((field) =>
      field.apiName === part ? { ...field, required: true } : field,
    ),
  });
  const names = await form(service, "Accounts");
  // The coordinates are one row, drawn at the latitude.
  const drawn = part === "Billing_Longitude" ? [other] : [other, part];
  expect(names.filter((name) => name.startsWith("Billing_"))).toEqual(drawn);
});

test("a field of the organization named like a part is copied and cleared with no address", async () => {
  const service = await saved("Leads", () => {}, { apiName: "Code" });
  const { id } = await service.create("Leads", {
    ...{ Last_Name: "Person", Company: "Example", City: "Sample", Code: "A1" },
  });
  const update = vi.spyOn(service, "update");
  scripted.hidden = ["Address"];
  expect(await form(service, "Leads", id)).toContain("Code");
  scripted.hidden = [];
  await form(service, "Leads", id);
  await userEvent.click(screen.getByRole("button", { name: "Clear All" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0]?.[2]).toEqual({ City: null });
});

test.each([
  "Leads",
  "Contacts",
  "Accounts",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
])("the form and the rules of %s know the same parts of an address", async (module) => {
  const service = await saved(module, () => {});
  const { fields } = await service.getModule(module);
  const byName = new Map(fields.map((field) => [field.apiName, field]));
  const rules = addressRulesList(resolveModuleScreenByApiName(module)?.form.rules ?? { owner: "" });
  expect(rules.length).toBeGreaterThan(0);
  for (const { field, coordinates, subfields = addressSubfieldApiNames(field) } of rules) {
    const known = [...subfields, coordinates].filter((name) => name && byName.has(name));
    expect(new Set(addressPartsAmong(byName.get(field), byName))).toEqual(new Set(known));
    // A module that lacked one would leave its name to a field of the organization.
    expect(known.filter((name) => byName.get(name ?? "")?.custom)).toEqual([]);
    expect(known).toHaveLength(
      subfields.length + (coordinates && !subfields.includes(coordinates) ? 1 : 0),
    );
  }
});
