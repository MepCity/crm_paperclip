import { createFixtureRecordService } from "@crm/core/records/fixture";
import { expect, test } from "vitest";
import {
  applySectionColumnOverrides,
  buildFormModel,
  fieldInView,
  resolveFormRules,
} from "@/components/records/form/form-model";
import { getModuleScreens, resolveModuleScreenByApiName } from "./registry";

const service = createFixtureRecordService({
  orgId: "form-layout-order",
  orgSlug: "form-layout-order",
  orgName: "Form layout order",
  userId: "user",
  role: "admin",
});
const ordered = getModuleScreens().flatMap(({ apiName, form }) =>
  form.fallbackColumns || typeof form.rules === "function" || form.rules.fallbackColumns
    ? [apiName]
    : [],
);

test("the modules with an order of their own are known", () => {
  expect(ordered).toEqual(expect.arrayContaining(["Accounts", "Contacts", "Quotes", "Invoices"]));
});

test.each(ordered)("the %s form follows a layout that the organization arranged", async (name) => {
  const form = resolveModuleScreenByApiName(name)?.form;
  if (!form) throw new Error("No form");
  const metadata = await service.getModule(name);
  const arranged = {
    ...metadata,
    layoutArranged: true as const,
    layout: metadata.layout.map((section) => ({
      ...section,
      columns: section.columns.map((column) => column.toReversed()),
    })),
  };
  const drawn = (module: typeof arranged | typeof metadata) => {
    const rules = resolveFormRules(form.rules, { mode: "create", metadata: module });
    const sections = applySectionColumnOverrides(
      buildFormModel(module, "create", rules, rules.readOnlyFields),
      form.fallbackColumns ?? rules.fallbackColumns,
      module,
      "create",
      rules,
      rules.readOnlyFields,
    );
    return {
      rules,
      names: sections.map(({ columns }) => columns.map((c) => c.map((f) => f.apiName))),
    };
  };
  const { rules, names } = drawn(arranged);
  const shown = new Set(
    metadata.fields.filter((f) => fieldInView(f, "create", rules)).map((f) => f.apiName),
  );
  expect(names).toEqual(
    arranged.layout.map(({ columns }) => columns.map((c) => c.filter((field) => shown.has(field)))),
  );
  // The untouched layout keeps the order the form comes with.
  const own = form.fallbackColumns ?? drawn(metadata).rules.fallbackColumns ?? {};
  metadata.layout.forEach((section, index) => {
    const columns = own[section.label];
    if (!columns) return;
    const placed = new Set(section.columns.flat().filter((field) => shown.has(field)));
    columns.forEach((column, side) => {
      const expected = column.filter((field) => placed.has(field));
      expect(drawn(metadata).names[index]?.[side]?.slice(0, expected.length)).toEqual(expected);
    });
  });
});
