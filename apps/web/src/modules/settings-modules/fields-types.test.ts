import { expect, test } from "vitest";
import { english, turkish } from "@/i18n/catalogs";
import { TYPE_LABELS, typeLabel } from "./fields-model";

test("every field type has a name in both languages", () => {
  const field = (extra: object) => ({ dataType: "text", ...extra }) as never;
  const names = [
    ...Object.values(TYPE_LABELS),
    ...[{ formula: {} }, { rollup: {} }, { radio: true }, { percent: true }].map((extra) =>
      typeLabel(field(extra)),
    ),
  ];
  const keys = new Map(Object.entries(english.settings.labels).map(([key, value]) => [value, key]));
  const inTurkish = turkish.settings.labels as Record<string, string>;
  expect(names.filter((name) => !inTurkish[keys.get(name) ?? ""])).toEqual([]);
  for (const catalogue of [english, turkish])
    for (const name of Object.values(catalogue.settings.leadFieldTypes))
      expect(name).not.toMatch(/_|^[a-z]/);
});

test("totals added up from line items are named formulas, a person's own field is not", () => {
  const total = { apiName: "Grand_Total", dataType: "currency" as const };
  expect(typeLabel(total)).toBe("Formula");
  expect(typeLabel({ ...total, apiName: "Sub_Total" })).toBe("Formula");
  expect(typeLabel({ ...total, custom: true })).toBe("Currency");
  expect(typeLabel({ ...total, apiName: "Adjustment" })).toBe("Currency");
});
