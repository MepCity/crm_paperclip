import { randomUUID } from "node:crypto";
import {
  CustomizationService,
  type LayoutDefinition,
  type LayoutRuleDefinition,
  schemaRevision,
} from "@crm/core/customization";
import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { ModuleFormClient } from "@/modules/module-form-client";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { render } from "@/test/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
afterEach(cleanup);

type Section = LayoutDefinition["sections"][number] & { columns: string[][]; fields: string[] };

/** An organization whose administrator saved a changed layout through the service. */
async function saved(
  module: string,
  change: (sections: Section[]) => void,
  added?: Partial<NewField> & { apiName: string },
  rule?: Partial<LayoutRuleDefinition["conditions"][number]>,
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
  // Met by the accounts of one rating only.
  if (rule)
    await new CustomizationService(ctx, port, true).execute(
      module,
      {
        expectedRevision: schemaRevision(port.readEffectiveSync(ctx.orgId, module)),
        command: {
          type: "layoutRule.save",
          rule: {
            ...{ name: "Acquired", description: "", primaryField: "field:Rating", active: true },
            conditions: [
              {
                criteria: { field: "field:Rating", comparator: "equal", value: "Acquired" },
                ...{ showFields: [], showSections: [], requireFields: [], ...rule },
              },
            ],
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

describe.each(sections)("a layout rule over a section with %s", (kind, change, added) => {
  /** The billing fields and the required ones, for a record that misses the rule and one that meets it. */
  const drawn = async (rule: Parameters<typeof saved>[3]) => {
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

  if (kind !== "only addresses")
    test("hides and shows a whole address", async () => {
      const [missed, met] = await drawn({ showFields: ["field:Billing_Address"] });
      expect(missed).toMatchObject({ billing: [], shipping: true });
      expect(met.billing).toContain("Billing_City");
      expect(met.billing).toHaveLength(new Set(met.billing).size);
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
  const inputs = (name: string) =>
    document.querySelectorAll(`[data-form-field="${name}"] input:not([readonly]):not(:disabled)`)
      .length;
  expect([inputs("Billing_City"), inputs("Shipping_City")]).toEqual([0, 1]);
});
