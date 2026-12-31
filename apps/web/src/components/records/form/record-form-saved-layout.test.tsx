import { randomUUID } from "node:crypto";
import {
  CustomizationService,
  type LayoutDefinition,
  schemaRevision,
} from "@crm/core/customization";
import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import type { RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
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
async function saved(module: string, change: (sections: Section[]) => void, added?: string) {
  const ctx = {
    ...{ orgId: randomUUID(), orgSlug: "saved-layout", orgName: "Saved layout" },
    ...{ userId: "admin", role: "admin" as const },
  };
  const records = createFixtureRecordService(ctx);
  await records.getModule(module);
  if (added)
    await addTestFields(ctx, module, [
      { ...fieldBase, dataType: "text", apiName: added, label: added },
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
    "Reason",
  );
  const { layout } = await service.getModule("Tasks");
  const wanted = layout.find(({ label }) => label === "Task Information")?.columns.flat() ?? [];
  for (const names of await both(service, "Tasks", { Subject: "Call" })) {
    const drawn = names.filter((name) => wanted.includes(name));
    expect(drawn[1]).toBe("Reason");
    expect(drawn).toEqual(wanted.filter((name) => drawn.includes(name)));
  }
});
