import { z } from "zod";
import type { FieldDefinition, FieldValue } from "../records/contract";
import type { JoinedReportPart } from "./types";

export const MAX_REPORT_CATEGORY_COLUMNS = 20;
export const MAX_REPORT_CATEGORIES = 50;
export const MAX_REPORT_CATEGORY_NAME = 100;
const name = z.string().trim().min(1).max(MAX_REPORT_CATEGORY_NAME);
const shared = {
  id: z.uuid(),
  source: z.string().trim().min(1).max(255),
  name,
  defaultName: name,
  blankName: name.nullable(),
};
const range = z.object({ name, start: z.number().nullable(), end: z.number().nullable() }).strict();

export const reportCategoryShape = z
  .discriminatedUnion("kind", [
    z
      .object({
        ...shared,
        kind: z.literal("number"),
        ranges: z.array(range).min(1).max(MAX_REPORT_CATEGORIES),
      })
      .strict(),
    z
      .object({
        ...shared,
        kind: z.literal("picklist"),
        categories: z
          .array(
            z
              .object({
                name,
                values: z.array(z.string().min(1).max(255)).min(1).max(1000),
              })
              .strict(),
          )
          .max(MAX_REPORT_CATEGORIES),
      })
      .strict(),
  ])
  .refine((column) => {
    const names = [
      ...categoryNames(column),
      column.defaultName,
      ...(column.blankName === null ? [] : [column.blankName]),
    ];
    if (new Set(names).size !== names.length) return false;
    if (column.kind === "picklist") {
      const values = column.categories.flatMap((category) => category.values);
      return new Set(values).size === values.length;
    }
    return validCategoryRanges(column.ranges);
  });

export type ReportCategory = z.infer<typeof reportCategoryShape>;

export function validCategoryRanges(
  ranges: readonly { start: number | null; end: number | null }[],
): boolean {
  return ranges.every(({ start, end }, index) => {
    const previous = ranges[index - 1];
    return (
      (start === null ? index === 0 : Number.isFinite(start)) &&
      (end === null ? index === ranges.length - 1 : Number.isFinite(end)) &&
      (start !== null || end !== null) &&
      (start === null || end === null || start < end) &&
      (!previous || (previous.end !== null && start !== null && previous.end <= start)) &&
      (end !== null || !previous || start === previous.end)
    );
  });
}

const categoryNames = (column: ReportCategory) =>
  (column.kind === "number" ? column.ranges : column.categories).map(({ name }) => name);

export const categoryPath = ({ id }: Pick<ReportCategory, "id">) => `@category:${id}`;
export const isCategoryPath = (path: string) => path.startsWith("@category:");

export function categoryField(column: ReportCategory, source: FieldDefinition): FieldDefinition {
  const names = [...categoryNames(column), column.defaultName];
  if (column.blankName !== null) names.push(column.blankName);
  return {
    apiName: categoryPath(column),
    label: column.name,
    dataType: "picklist",
    picklist: names.map((label, index) => ({ storedValue: String(index), displayValue: label })),
    views: { ...source.views, create: false, edit: false, quickCreate: false },
    required: false,
    readOnly: true,
    massUpdate: false,
    unique: false,
    custom: true,
  };
}

/** Match stored values, including configured options that have since been retired. */
export function categoryValue(column: ReportCategory): (value: FieldValue | undefined) => string {
  const size = column.kind === "number" ? column.ranges.length : column.categories.length;
  const byValue =
    column.kind === "picklist"
      ? new Map(
          column.categories.flatMap(({ values }, index) =>
            values.map((value) => [value, index] as const),
          ),
        )
      : null;
  return (value) => {
    if (value == null || value === "") return String(size + Number(column.blankName !== null));
    if (byValue) return String(byValue.get(String(value)) ?? size);
    if (column.kind === "number") {
      const number = typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : value;
      if (typeof number === "number" && Number.isFinite(number)) {
        const index = column.ranges.findIndex(
          ({ start, end }) => (start === null || number >= start) && (end === null || number < end),
        );
        if (index >= 0) return String(index);
      }
    }
    return String(size);
  };
}

/** The columns JSON array also holds report-local column definitions, keyed by their paths. */
type StoredColumns = readonly (
  | string
  | { category: ReportCategory }
  | { joined: readonly JoinedReportPart[] }
)[];
export const packReportColumns = ({
  columns,
  categories,
  joined,
}: {
  columns: readonly string[];
  categories?: readonly ReportCategory[] | undefined;
  joined?: readonly JoinedReportPart[] | undefined;
}): StoredColumns =>
  joined ? [{ joined }] : [...columns, ...(categories ?? []).map((category) => ({ category }))];

export function unpackReportColumns(stored: StoredColumns) {
  const columns: string[] = [];
  const categories: ReportCategory[] = [];
  let joined: readonly JoinedReportPart[] | undefined;
  for (const item of stored) {
    if (typeof item === "string") columns.push(item);
    else if ("joined" in item) joined = item.joined;
    else categories.push(item.category);
  }
  return { columns, ...(categories.length ? { categories } : {}), ...(joined ? { joined } : {}) };
}
