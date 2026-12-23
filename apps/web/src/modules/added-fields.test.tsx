import type { OrgContext } from "@crm/core";
import { isRuleWritable } from "@crm/core/automation/model";
import { addTestFields, everyField, fieldBase } from "@crm/core/customization/test-fields";
import { isReportGroupable, isReportNumber } from "@crm/core/definitions/report-fields";
import {
  type FieldDefinition,
  type FieldValue,
  type ModuleMetadata,
  NO_SUBFORM_MODULES,
} from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { comparatorsFor } from "@/components/records/criteria/criteria-draft";
import { FieldInput } from "@/components/records/form/field-input";
import {
  buildFormModel,
  defaultFormValues,
  formFields,
  resolveFormRules,
} from "@/components/records/form/form-model";
import { quickCreateFields } from "@/components/records/form/quick-create-dialog";
import { effectiveFilterGroups } from "@/components/records/list/effective-fields";
import { initialFilterDraft } from "@/components/records/list/filter-editor";
import { massUpdateFieldsInLayoutOrder } from "@/components/records/list/mass-update-fields";
import { resolveMergeCriterionFields } from "@/components/records/merge/merge-config";
import { resolveSortFieldLabels } from "@/lib/records/sort-fields";
import { valueText } from "@/lib/records/value-text";
import { moduleScreens } from "./registry";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/crm/dev-admin/tab/Leads/list",
  useSearchParams: () => new URLSearchParams(),
}));
afterEach(cleanup);

const ctx: OrgContext = {
  orgId: "added-fields",
  orgSlug: "added-fields",
  orgName: "Added fields",
  userId: "user",
  role: "admin",
};
const format = { locale: "tr-TR", timeZone: "Europe/Istanbul", language: "tr" };
/** A stored value of each added field and the text a list shows for it. */
const samples: Record<string, [FieldValue, string]> = {
  Note: ["N-1", "N-1"],
  Memo: ["Two lines", "Two lines"],
  Mail: ["a@example.test", "a@example.test"],
  Line: ["0212", "0212"],
  Link: ["https://example.test", "https://example.test"],
  Count: [4, "4"],
  Ratio: [2.5, "2,5"],
  Share: [12.5, "%12,5"],
  Cost: [1250.75, "₺1.250,75"],
  Serial: ["9007199254740993", "9007199254740993"],
  Checked: [true, "Evet"],
  Day: ["2026-03-01", "1 Mar 2026"],
  Moment: ["2026-02-28T22:30:00.000Z", "1 Mar 2026 01:30"],
  Choice: ["a", "a label"],
  Grade: ["gold", "gold label"],
  Choices: [["x", "z"], "x label, z label"],
  Product: [{ module: "Products", id: "1", name: "Boiler" }, "Boiler"],
  Partners: [
    [
      { module: "Accounts", id: "1", name: "Alpha" },
      { module: "Accounts", id: "restricted:1", name: "No access" },
    ],
    "Alpha, Erişim yok",
  ],
  Photos: [[{ id: "file-1", name: "front.png", size: 9, type: "image/png" }], "front.png"],
  Papers: [
    [
      { id: "file-2", name: "offer.pdf", size: 9, type: "application/pdf" },
      { id: "file-3", name: "plan.pdf", size: 9, type: "application/pdf" },
    ],
    "offer.pdf, plan.pdf",
  ],
  Engineer: ["user", "Ayşe"],
  Number: ["K-7/26", "K-7/26"],
  Total: [5003, "₺5.003,00"],
};

/** Fields whose values are files. */
const FILES = ["Photos", "Papers"];
/** Fields the system fills in. */
const GIVEN = ["Number", "Total"];

/**
 * Every place that shows, asks for or uses fields reads the module's live fields. A place with a
 * list of its own forgets the fields an organization added, and this test names the field.
 */
describe.each(moduleScreens.map((screenOf) => [screenOf.apiName, screenOf] as const))(
  "fields added to %s",
  (apiName, definition) => {
    let module: ModuleMetadata;
    let added: readonly FieldDefinition[];
    beforeAll(async () => {
      await addTestFields(ctx, apiName);
      module = await createFixtureRecordService(ctx).getModule(apiName);
      added = module.fields.filter((field) => field.custom);
    });
    const missing = (shown: Iterable<string>, except: readonly string[] = []) => {
      const names = new Set(shown);
      return everyField
        .map((field) => field.apiName)
        .filter((name) => !names.has(name) && !except.includes(name));
    };
    const names = (fields: readonly FieldDefinition[]) => fields.map((field) => field.apiName);

    it("reach the form, its quick version and the starting values", () => {
      expect(missing(names(added))).toEqual([]);
      const rules = resolveFormRules(definition.form.rules, { mode: "create", metadata: module });
      const sections = buildFormModel(module, "create", rules, rules.readOnlyFields);
      const form = formFields(module, sections, "create", rules);
      // A number the system gives appears once the record exists.
      expect(missing(names(form), GIVEN)).toEqual([]);
      for (const name of GIVEN) expect(names(form)).not.toContain(name);
      expect(missing(names(quickCreateFields(module)), GIVEN)).toEqual([]);
      expect(defaultFormValues(form, "Europe/Istanbul")).toMatchObject({
        Count: 3,
        Checked: true,
        Day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
    });

    it("reach the record page and can be edited there", () => {
      const fields = Object.fromEntries(
        Object.entries(samples).map(([name, [value]]) => [name, value]),
      );
      const sections = definition.detail.sections(module, { id: "1", fields });
      const rows = sections.flatMap((section) => section.fields ?? []);
      expect(missing(rows.map((row) => row.field.apiName))).toEqual([]);
      const editable = added.filter(definition.detail.inlineEditable);
      expect(missing(names(editable), GIVEN)).toEqual([]);
    });

    it("reach filters, views, sorting, mass update and duplicate search", () => {
      const groups = effectiveFilterGroups(
        definition.list.filterGroups,
        module.fields,
        definition.list.linkField,
        "",
        { users: [{ id: "user", label: "Ayşe" }] },
      );
      const items = groups.find((group) => group.id === "fields")?.items ?? [];
      expect(missing(items.flatMap((item) => (item.editor ? item.id : [])))).toEqual([]);
      for (const name of ["Choice", "Choices", "Engineer"])
        expect(items.find((item) => item.id === name)?.editor?.options?.length).toBeGreaterThan(0);
      for (const item of items)
        if (item.editor) expect(initialFilterDraft(item.editor)).toBeTruthy();
      for (const field of added) expect(comparatorsFor(field).length).toBeGreaterThan(0);
      const sorts = resolveSortFieldLabels(
        {
          sortFieldLabels: definition.list.sortFieldLabels,
          linkField: definition.list.linkField,
          linkFieldLabel: definition.list.linkFieldLabel,
        },
        module.fields,
      );
      // A set of choices or records has no order.
      expect(
        missing(
          sorts.map((sort) => sort.apiName),
          ["Choices", "Partners", ...FILES],
        ),
      ).toEqual([]);
      expect(
        missing(names(massUpdateFieldsInLayoutOrder(module)), [...GIVEN, "Partners", ...FILES]),
      ).toEqual([]);
      if (definition.merge)
        expect(
          missing(names(resolveMergeCriterionFields(definition.merge, module.fields)), [
            "Checked",
            "Choices",
            "Engineer",
            "Moment",
            "Partners",
            ...FILES,
          ]),
        ).toEqual([]);
    });

    it("reach reports, dashboards, rules and approvals", () => {
      const used = added.filter((field) => isReportGroupable(field) || isReportNumber(field));
      expect(missing(names(used), ["Memo", "Choices", "Partners", ...FILES])).toEqual([]);
      expect(
        missing(names(added.filter(isRuleWritable)), [...GIVEN, "Partners", ...FILES]),
      ).toEqual([]);
    });
  },
);

it.each(
  moduleScreens
    .filter(({ apiName }) => !NO_SUBFORM_MODULES.has(apiName))
    .map((definition) => [definition.apiName, definition] as const),
)(
  "a subform added to %s is on its form and record page and nowhere else",
  async (apiName, screenOf) => {
    const org = { ...ctx, orgId: "added-subforms" };
    await addTestFields(org, apiName, [
      {
        ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
        ...{ apiName: "Work", label: "Work", dataType: "subform" },
        subform: {
          ...{ type: "standard", maxRows: 5, reorder: true },
          columns: [{ apiName: "Task", label: "Task", dataType: "text" }],
        },
      },
    ]);
    const module = await createFixtureRecordService(org).getModule(apiName);
    const field = module.fields.find(
      (candidate) => candidate.apiName === "Work",
    ) as FieldDefinition;
    const work = [{ id: "r", Task: "Build" }];
    const rules = resolveFormRules(screenOf.form.rules, { mode: "create", metadata: module });
    const sections = buildFormModel(module, "create", rules, rules.readOnlyFields);
    expect(formFields(module, sections, "create", rules)).toContainEqual(field);
    expect(
      screenOf.detail
        .sections(module, { id: "1", fields: { Work: work } })
        .flatMap((section) => section.fields),
    ).toContainEqual(expect.objectContaining({ field, value: work }));
    expect(valueText(field, work, {}, format)).toBe("Satır: 1");
    expect(quickCreateFields(module)).not.toContainEqual(field);
    expect(massUpdateFieldsInLayoutOrder(module)).not.toContainEqual(field);
    expect(comparatorsFor(field)).toEqual([]);
    expect(isRuleWritable(field)).toBe(false);
    expect(isReportGroupable(field) || isReportNumber(field)).toBe(false);
    const { filterGroups, linkField } = screenOf.list;
    const items = effectiveFilterGroups(filterGroups, module.fields, linkField, "")
      .flatMap((group) => group.items)
      .map((item) => item.id);
    expect(items).not.toContain("Work");
  },
);

it("shows and asks for every kind of added field", async () => {
  await addTestFields({ ...ctx, orgId: "added-inputs" }, "Leads");
  const module = await createFixtureRecordService({ ...ctx, orgId: "added-inputs" }).getModule(
    "Leads",
  );
  for (const { apiName } of everyField) {
    const field = module.fields.find((item) => item.apiName === apiName) as FieldDefinition;
    const [value, text] = samples[apiName] ?? [null, ""];
    expect(valueText(field, value, { user: "Ayşe" }, format), apiName).toBe(text);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <FieldInput
          field={{ ...field, required: false }}
          value={value}
          users={[{ id: "user", name: "Ayşe", email: "" }]}
          onChange={() => {}}
          errorMessage="Wrong."
        />
      </QueryClientProvider>,
    );
    // Every input carries its message, or a refused value looks saved.
    expect(screen.getAllByText("Wrong.").length, apiName).toBeGreaterThan(0);
    cleanup();
  }
});
