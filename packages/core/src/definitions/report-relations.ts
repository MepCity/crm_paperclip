import type { Criteria, FieldDefinition } from "../records/contract";
import { isMadeModule } from "../records/made-modules";
import { isSubform, subformColumns } from "../records/subform";
import { isCategoryPath, type ReportCategory } from "./report-categories";
import type { JoinedReportPart } from "./types";

/** Record modules a report can be built on, by the record service's API name. */
export const REPORT_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Tasks",
  "Events",
  "Calls",
  "Products",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
  "Price_Books",
  "Services__s",
  "Appointments__s",
  "Partner_Companies",
  "Partner_Contacts",
  "Deal_Registrations",
  "Projects",
  "Campaigns",
  "Cases",
  "Solutions",
  "Notes",
] as const;

/**
 * Records that join two others, with every link of theirs. They are only offered as related
 * records, and one that names a record the reader may not see is left out like in a related list.
 */
export const REPORT_JOIN_LINKS: Readonly<Record<string, readonly string[]>> = {
  Campaign_Members: ["Campaign", "Lead", "Contact"],
  Contact_Roles: ["Deal", "Contact"],
  Project_Milestones: ["Project"],
  Project_Time_Logs: ["Project", "Task"],
};
const RELATED_MODULES: readonly string[] = [...REPORT_MODULES, ...Object.keys(REPORT_JOIN_LINKS)];
export const isRelatedReportModule = (module: string) =>
  RELATED_MODULES.includes(module) || isMadeModule(module);

/** As the reference CRM limits them. */
export const MAX_PARENT_RELATIONS = 5;
/** Every further child multiplies the rows of the others. */
export const MAX_CHILD_RELATIONS = 2;
export const MAX_RELATION_DEPTH = 3;
export const MAX_REPORT_RELATIONS = 20;

/** A module joined to the primary module or to an earlier child relation. */
export interface ReportRelation {
  /**
   * `parent`: `link` is a lookup of the report's module. `child`: a lookup of `module` to it.
   * `subform`: a list of rows in the report's own module, which `module` repeats.
   */
  type: "parent" | "child" | "subform";
  module: string;
  link: string;
  /** Key of the child relation this link starts from. Omit for a direct relation. */
  from?: string | undefined;
  /** `matching` leaves out the records without a related record, `all` keeps them. */
  include: "all" | "matching";
}

/** Identity of a relation inside one report; no field name holds `<` or `>`. */
export const relationKey = ({ type, module, link, from }: Omit<ReportRelation, "include">) => {
  const step = type === "parent" ? `${link}>${module}` : `${module}<${link}`;
  return from ? `${from}/${step}` : step;
};
export const relationDepth = (key: string) => key.split("/").length;
const PATH = /^([^.]*[<>][^.]*)\.(.+)$/;
/** What a relation adds to the fields of a report, out of those of its module. */
export const relationFields = <T extends FieldDefinition>(
  { type, link }: Pick<ReportRelation, "type" | "link">,
  fields: readonly T[],
): readonly FieldDefinition[] =>
  type === "subform"
    ? subformColumns(fields.find((field) => field.apiName === link) ?? {})
    : fields;
/** Name of a related field in columns, criteria, grouping, summaries and order. */
export const relatedPath = (relation: string, field: string) => `${relation}.${field}`;
export function splitPath(path: string): { relation: string | null; field: string } {
  const [, relation, field] = PATH.exec(path) ?? [];
  return relation && field ? { relation, field } : { relation: null, field: path };
}

/** The field under the name the report uses for it. */
export const relatedField = <T extends FieldDefinition>(relation: string, field: T): T => ({
  ...field,
  apiName: relatedPath(relation, field.apiName),
});

const targets = (field: FieldDefinition): readonly string[] =>
  field.dataType === "lookup" && field.lookup
    ? (field.lookup.modules ?? [field.lookup.module])
    : [];
/** Whether these records can be joined through `field`, a field of the module that links. */
export const linksTo = (field: FieldDefinition | undefined, module: string) =>
  field !== undefined && targets(field).includes(module);

export interface ReportRelationOption extends Omit<ReportRelation, "include"> {
  linkField: FieldDefinition;
}
/** Every relation of `primary`, from the lookups in the metadata of the modules. */
export function relationOptions(
  primary: string,
  modules: readonly { apiName: string; fields: readonly FieldDefinition[] }[],
): ReportRelationOption[] {
  const known = new Set(modules.map((module) => module.apiName));
  const own = modules.find((module) => module.apiName === primary)?.fields ?? [];
  return [
    ...own.flatMap((linkField) =>
      targets(linkField)
        .filter((module) => known.has(module) && !REPORT_JOIN_LINKS[module])
        .map((module) => ({ type: "parent" as const, module, link: linkField.apiName, linkField })),
    ),
    ...own.filter(isSubform).map((linkField) => ({
      type: "subform" as const,
      module: primary,
      link: linkField.apiName,
      linkField,
    })),
    ...modules.flatMap(({ apiName, fields }) =>
      fields
        .filter((field) => linksTo(field, primary))
        .map((linkField) => ({
          type: "child" as const,
          module: apiName,
          link: linkField.apiName,
          linkField,
        })),
    ),
  ];
}

export const criteriaFields = (criteria: Criteria | null): string[] =>
  !criteria ? [] : "group" in criteria ? criteria.group.flatMap(criteriaFields) : [criteria.field];

type Referenced = {
  joined?: readonly JoinedReportPart[] | undefined;
  module: string;
  columns: readonly string[];
  categories?: readonly ReportCategory[] | undefined;
  criteria: Criteria | null;
  grouping: readonly { field: string }[];
  aggregates: readonly { field: string }[];
  sort: { field: string } | null;
  related?: readonly ReportRelation[] | undefined;
};
/** Every module a report reads. A reader needs all of them. */
export const reportModules = (
  report: Pick<Referenced, "module" | "related" | "joined">,
): string[] => [
  ...new Set([
    report.module,
    ...(report.related ?? []).map((relation) => relation.module),
    ...(report.joined ?? []).flatMap(reportModules),
  ]),
];
/** Every field a report names, wherever it is used, and the links it reads through. */
export function reportFieldNames(report: Referenced): { module: string; field: string }[] {
  const related = new Map((report.related ?? []).map((item) => [relationKey(item), item]));
  return [
    ...[
      ...report.columns,
      ...(report.categories ?? []).map(({ source }) => source),
      ...criteriaFields(report.criteria),
      ...report.grouping.map((group) => group.field),
      ...report.aggregates.map((item) => item.field),
      ...(report.sort ? [report.sort.field] : []),
    ]
      .filter((path) => !isCategoryPath(path) && !recordCountModule(path))
      .map((path) => {
        const { relation, field } = splitPath(path);
        const known = relation === null ? undefined : related.get(relation);
        // Whoever may see a subform sees all of its columns.
        return {
          module: known?.module ?? report.module,
          field: known?.type === "subform" ? known.link : field,
        };
      }),
    ...(report.joined ?? []).flatMap((part) => reportFieldNames({ ...part, grouping: [] })),
    ...[...related.values()].map(({ type, module, link, from }) => ({
      module: type === "parent" ? (from && related.get(from)?.module) || report.module : module,
      field: link,
    })),
  ];
}

export const recordCountPath = (module: string) => `@records:${module}`;
export const recordCountModule = (path: string) =>
  path.startsWith("@records:") ? path.slice("@records:".length) : null;
