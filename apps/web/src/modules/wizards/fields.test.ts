import { addTestFields, fieldBase, type NewField } from "@crm/core/customization/test-fields";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { expect, it } from "vitest";
import { quotesScreenDefinition } from "@/modules/quotes/definition";
import { wizardFormFields } from "./fields";

it("joins the totals to the product lines, not to rows that an administrator added", async () => {
  const ctx = {
    ...{ orgId: "wizard-fields", orgSlug: "wizards", orgName: "Wizards", userId: "ada" },
    role: "admin" as const,
  };
  await addTestFields(ctx, "Quotes", [
    {
      ...{ ...fieldBase, massUpdate: false, acceptsJsonArray: true },
      ...{ apiName: "Visits", label: "Visits", dataType: "subform" },
      subform: {
        ...{ type: "standard", maxRows: 5, reorder: true },
        columns: [{ apiName: "Topic", label: "Topic", dataType: "text" }],
      },
    } as NewField,
  ]);
  const metadata = await createFixtureRecordService(ctx).getModule("Quotes");
  const { rules, fallbackColumns } = quotesScreenDefinition.form;
  const form = wizardFormFields(metadata, rules, fallbackColumns);
  expect(form.sections.flatMap(({ fields }) => fields)).toContain("Visits");
  expect(form.companions.Visits).toBeUndefined();
  expect(form.companions.Quoted_Items).toContain("Discount");
});
