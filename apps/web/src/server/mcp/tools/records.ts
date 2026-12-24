import { NotFoundError, ValidationError } from "@crm/core/errors";
import type { Comparator, Criteria, ModuleMetadata, SortSpec } from "@crm/core/records";
import { criteriaFit } from "@crm/core/records/criteria-fit";
import { z } from "zod";
import { recordName } from "@/server/record-name";
import { defineTool, fittingRows, type ToolContext } from "../tool";
import { compactRecord, TEXT_LIMIT } from "../values";
import { moduleInput, readModule } from "./modules";

const OPERATORS = [
  "equal",
  "not_equal",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "less_than",
  "less_equal",
  "greater_than",
  "greater_equal",
  "between",
  "not_between",
  "is_empty",
  "is_not_empty",
] as const satisfies readonly Comparator[];

/** Values of all filters of a call together: each of them is compared with every record. */
const FILTER_VALUES = 200;

const plain = z.union([z.string().max(2000), z.number(), z.boolean()]);
const filterInput = z.strictObject({
  field: z.string().min(1).max(100).describe("API name of the field."),
  operator: z.enum(OPERATORS),
  value: z
    .union([plain, z.array(plain).max(100)])
    .optional()
    .describe(
      "Stored value of a pick list, id of a record for a lookup, user id for an owner, YYYY-MM-DD for dates. [from, to] with between. A list with equal means any of them. Nothing with is_empty and is_not_empty.",
    ),
});

/** What getRecords and getRecordCount choose records by. */
const choiceInput = {
  module: moduleInput,
  view: z
    .string()
    .max(100)
    .optional()
    .describe(
      "Id of a custom view from getCustomViews. Without it: all records of the module, for leads those not converted yet.",
    ),
  filters: z
    .array(filterInput)
    .max(25)
    .optional()
    .describe(`At most ${FILTER_VALUES} values in all filters together.`),
  match: z.enum(["all", "any"]).default("all").describe("Whether all filters have to fit, or one."),
  search: z.string().max(200).optional().describe("Text that the records contain."),
};
export const pageInput = z.number().int().min(1).max(10_000).default(1);
export const perPageInput = z.literal([10, 20, 30, 40, 50, 100]).default(20);

type Filter = z.output<typeof filterInput>;

const DAY_TYPES = ["date", "datetime"];
/** Which filters a field takes, for a model that chose another one. */
function filterHelp(dataType: string): string {
  if (DAY_TYPES.includes(dataType))
    return "equal, not_equal, less_than, less_equal, greater_than or greater_equal with a day as YYYY-MM-DD, or between with two of them, the earlier one first";
  if (["integer", "double", "currency", "bigint"].includes(dataType))
    return "equal, not_equal, less_than, less_equal, greater_than or greater_equal with a number, or between with two of them, the smaller one first";
  if (dataType === "boolean") return "equal with true or false";
  if (dataType.includes("picklist")) return "equal or not_equal with a stored value from getFields";
  if (dataType.endsWith("lookup")) return "equal or not_equal with an id";
  return "equal, not_equal, contains, not_contains, starts_with or ends_with with a text";
}

function criteriaOf(
  { fields, apiName }: ModuleMetadata,
  filters: readonly Filter[] = [],
  match: "all" | "any" = "all",
): Criteria | undefined {
  if (!filters.length) return undefined;
  const values = filters.reduce(
    (sum, { value }) => sum + (Array.isArray(value) ? value.length : 1),
    0,
  );
  if (values > FILTER_VALUES)
    throw new ValidationError({
      filters: [
        `The filters have ${values} values together, ${FILTER_VALUES} are allowed. Split the call.`,
      ],
    });
  const group = filters.map(({ field: name, operator, value }): Criteria => {
    const field = fields.find(({ apiName }) => apiName === name);
    if (!field) throw new ValidationError({ filters: [unknownField(apiName, name)] });
    const empty = operator === "is_empty" || operator === "is_not_empty";
    if (!empty && value === undefined)
      throw new ValidationError({ filters: [`The filter on "${name}" needs a value.`] });
    if (field.masked)
      throw new ValidationError({
        filters: [`"${name}" is masked for this person, so nothing can be filtered by it.`],
      });
    const { lookup } = field;
    const one = (item: string | number | boolean) =>
      field.dataType === "lookup" &&
      lookup &&
      !lookup.modules &&
      typeof item === "string" &&
      (operator === "equal" || operator === "not_equal")
        ? { module: lookup.module, id: item }
        : item;
    const checked = (criteria: Criteria): Criteria => {
      if (criteriaFit(criteria, fields)) return criteria;
      throw new ValidationError({
        filters: [
          `The filter on "${name}" (${field.dataType}) does not fit. It takes ${filterHelp(field.dataType)}; is_empty and is_not_empty without a value.`,
        ],
      });
    };
    const criterion = (item: string | number | boolean): Criteria => {
      const compare = (comparator: Comparator): Criteria =>
        checked({ field: name, comparator, value: one(item) });
      // The records compare days with "before", "on" and "after" only.
      if (DAY_TYPES.includes(field.dataType) && operator === "less_equal")
        return { groupOperator: "or", group: [compare("less_than"), compare("equal")] };
      if (DAY_TYPES.includes(field.dataType) && operator === "greater_equal")
        return { groupOperator: "or", group: [compare("greater_than"), compare("equal")] };
      return compare(operator);
    };
    if (empty) return checked({ field: name, comparator: operator, value: null });
    if (!Array.isArray(value)) return criterion(value as string | number | boolean);
    if (operator === "between" || operator === "not_between")
      return checked({ field: name, comparator: operator, value });
    return { groupOperator: operator === "not_equal" ? "and" : "or", group: value.map(criterion) };
  });
  return { groupOperator: match === "any" ? "or" : "and", group };
}

const unknownField = (module: string, field: string) =>
  `${module} has no field "${field}" that you may see. getFields gives the API names.`;

export function checkFields({ apiName, fields }: ModuleMetadata, names: readonly string[]): void {
  const missing = names.filter(
    (name) => name !== "id" && !fields.some((field) => field.apiName === name),
  );
  if (missing.length)
    throw new ValidationError({ fields: missing.map((name) => unknownField(apiName, name)) });
}

/** The view asked for, or the one that shows all records of a module, as its page opens with. */
export async function viewOf({ records }: ToolContext, module: string, asked?: string) {
  if (asked) return records.getView(module, asked);
  const views = await records.listViews(module);
  const view = views.find(({ isDefault }) => isDefault) ?? views[0];
  if (!view) throw new NotFoundError(`${module} has no custom view that you may see.`);
  return view;
}

async function choose(
  tools: ToolContext,
  input: Pick<z.output<typeof listInput>, "module" | "view" | "filters" | "match" | "search">,
) {
  const module = await readModule(tools, input.module);
  const view = await viewOf(tools, module.apiName, input.view);
  const filters = criteriaOf(module, input.filters, input.match);
  return {
    module,
    view,
    query: {
      viewId: view.id,
      ...(filters ? { filters } : {}),
      ...(input.search ? { search: input.search } : {}),
    },
  };
}

const listInput = z.strictObject({
  ...choiceInput,
  fields: z
    .array(z.string().max(100))
    .max(50)
    .optional()
    .describe("API names of the fields you need. Without it: the columns of the view."),
  sort_by: z.string().max(100).optional().describe("API name of a field."),
  sort_order: z.enum(["asc", "desc"]).default("asc"),
  page: pageInput,
  per_page: perPageInput,
});

export const getRecords = defineTool({
  name: "getRecords",
  title: "List records",
  description:
    "Records of one module, page by page, chosen by a custom view, filters and a text, sorted by one field. Name the fields you need. For sums, groups or fields of related records take executeCOQLQuery; to know only how many there are, getRecordCount.",
  access: "read",
  input: listInput,
  module: ({ module }) => module,
  async run(tools, input) {
    const { module, view, query } = await choose(tools, input);
    const fields = input.fields?.length
      ? input.fields
      : view.columns.filter((name) => module.fields.some((field) => field.apiName === name));
    checkFields(module, input.sort_by ? [...fields, input.sort_by] : fields);
    if (module.fields.some(({ apiName, masked }) => masked && apiName === input.sort_by))
      throw new ValidationError({
        sort_by: [`"${input.sort_by}" is masked for this person, so nothing can be sorted by it.`],
      });
    const sort: SortSpec | undefined = input.sort_by
      ? { field: input.sort_by, order: input.sort_order }
      : undefined;
    const page = await tools.records.list(module.apiName, {
      ...query,
      fields,
      ...(sort ? { sort } : {}),
      page: input.page,
      perPage: input.per_page,
    });
    return pageAnswer(
      input.page,
      page.moreRecords,
      await Promise.all(page.records.map((record) => compactRecord(tools, module, record))),
    );
  },
});

/** A page of records with what to do about the rest. */
export function pageAnswer(page: number, more: boolean, records: readonly unknown[]) {
  const { rows, cut } = fittingRows(records);
  return {
    records: rows,
    page,
    ...(more ? { next_page: page + 1 } : {}),
    ...(cut
      ? {
          note: `Only the first ${rows.length} of ${records.length} records of this page fit. Ask for fewer fields or a smaller per_page.`,
        }
      : {}),
  };
}

export const getRecordCount = defineTool({
  name: "getRecordCount",
  title: "Count records",
  description:
    "How many records of one module fit a custom view, filters and a text. For a count per group take executeCOQLQuery with COUNT and GROUP BY.",
  access: "read",
  input: z.strictObject(choiceInput),
  module: ({ module }) => module,
  async run(tools, input) {
    const { module, query } = await choose(tools, input);
    return { module: module.apiName, count: await tools.records.count(module.apiName, query) };
  },
});

export const getRecord = defineTool({
  name: "getRecord",
  title: "Get a record",
  description:
    "One record by its id, with every field that has a value, or only the fields you name.",
  access: "read",
  input: z.strictObject({
    module: moduleInput,
    id: z.string().min(1).max(60).describe("Id of the record."),
    fields: z.array(z.string().max(100)).max(100).optional(),
  }),
  module: ({ module }) => module,
  async run(tools, { module: name, id, fields }) {
    const module = await readModule(tools, name);
    if (fields) checkFields(module, fields);
    const record = await tools.records.get(module.apiName, id);
    const shown = fields
      ? {
          ...record,
          fields: Object.fromEntries(
            Object.entries(record.fields).filter(([field]) => fields.includes(field)),
          ),
        }
      : record;
    return compactRecord(tools, module, shown, TEXT_LIMIT.record);
  },
});

export const searchRecords = defineTool({
  name: "searchRecords",
  title: "Search records",
  description:
    "Finds a text of at least three characters in the records of all modules, or of those you name, for example a person, a company, an e-mail address or a phone number. Answers name and id per module; getRecord gives the rest.",
  access: "read",
  input: z.strictObject({
    text: z.string().trim().min(3).max(200),
    modules: z.array(moduleInput).min(1).max(20).optional(),
    page: pageInput,
    per_page: z.number().int().min(1).max(50).default(5).describe("Records per module."),
  }),
  async run(tools, { text, modules, page, per_page }) {
    if (modules) await Promise.all(modules.map((module) => readModule(tools, module)));
    const groups = await tools.records.search({
      text,
      page,
      perPage: per_page,
      ...(modules ? { modules } : {}),
    });
    return {
      results: groups
        .filter(({ total }) => total > 0)
        .map(({ module, total, records }) => ({
          module,
          found: total,
          records: records.map((record) => ({ id: record.id, name: recordName(module, record) })),
        })),
    };
  },
});

export const getCustomViews = defineTool({
  name: "getCustomViews",
  title: "List custom views",
  description:
    'The custom views of one module: saved selections of records such as "My open deals". Their ids go into getRecords and getRecordCount.',
  access: "read",
  input: z.strictObject({ module: moduleInput }),
  module: ({ module }) => module,
  async run(tools, input) {
    const { apiName } = await readModule(tools, input.module);
    const views = await tools.records.listViews(apiName);
    return {
      module: apiName,
      views: views.map(({ id, name, isDefault }) => ({
        view: id,
        name,
        ...(isDefault ? { default: true } : {}),
      })),
    };
  },
});
