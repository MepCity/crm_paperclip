import { z } from "zod";
import { addDays, startOfZonedDay } from "../format";

/** The features whose unused items the admin tools find and delete. Safe in the browser. */
export const ADMIN_TOOLS = [
  "templates",
  "views",
  "workflows",
  "reports",
  "roles",
  "profiles",
  "webforms",
] as const;
export type AdminTool = (typeof ADMIN_TOOLS)[number];

/** Why an item cannot be deleted here. */
export type ItemBlock = "in_use" | "waiting_submissions";

export interface AdminToolItem {
  id: string;
  name: string;
  module: string | null;
  /** Ids of users; null when nobody is known. */
  createdBy: string | null;
  modifiedBy: string | null;
  createdAt: string | null;
  modifiedAt: string | null;
  /** Null: never, as far as the application knows. */
  lastUsedAt: string | null;
  status: "active" | "inactive" | "draft" | null;
  /** What starts a workflow rule. */
  trigger: WorkflowStart | null;
  /** Users with this role or profile. */
  users: number | null;
  folder: string | null;
  blocked: ItemBlock | null;
}
export const WORKFLOW_STARTS = [
  "create",
  "edit",
  "create_or_edit",
  "delete",
  "field",
  "note",
  "date",
] as const;
export type WorkflowStart = (typeof WORKFLOW_STARTS)[number];

export const CRITERIA_FIELDS = [
  "name",
  "module",
  "createdBy",
  "createdAt",
  "modifiedBy",
  "modifiedAt",
  "lastUsedAt",
  "status",
  "trigger",
  "folder",
  "users",
] as const;
export type CriteriaField = (typeof CRITERIA_FIELDS)[number];
export type CriteriaOperator =
  | "contains"
  | "not_contains"
  | "is"
  | "is_not"
  | "before"
  | "after"
  | "never"
  | "at_most";

const TEXT = ["contains", "not_contains", "is"] as const;
const CHOICE = ["is", "is_not"] as const;
const DATE = ["before", "after"] as const;
export const OPERATORS: Readonly<Record<CriteriaField, readonly CriteriaOperator[]>> = {
  name: TEXT,
  folder: TEXT,
  module: CHOICE,
  createdBy: CHOICE,
  modifiedBy: CHOICE,
  status: CHOICE,
  trigger: CHOICE,
  createdAt: DATE,
  modifiedAt: DATE,
  lastUsedAt: ["never", "before", "after"],
  users: ["is", "at_most"],
};

const COMMON = ["name", "createdBy", "createdAt", "modifiedBy", "modifiedAt"] as const;
/** What each feature can be filtered by; the last use comes first where it is known. */
export const TOOL_FIELDS: Readonly<Record<AdminTool, readonly CriteriaField[]>> = {
  templates: ["lastUsedAt", ...COMMON, "module", "status"],
  views: ["lastUsedAt", ...COMMON, "module"],
  workflows: ["lastUsedAt", ...COMMON, "module", "status", "trigger"],
  reports: ["lastUsedAt", ...COMMON, "module", "folder"],
  roles: ["users", ...COMMON],
  profiles: ["users", ...COMMON],
  webforms: ["lastUsedAt", ...COMMON, "module", "status"],
};

export const MAX_CRITERIA = 10;
export interface Criterion {
  field: CriteriaField;
  operator: CriteriaOperator;
  value: string;
}

const criterion = z
  .object({
    field: z.enum(CRITERIA_FIELDS),
    operator: z.enum([
      "contains",
      "not_contains",
      "is",
      "is_not",
      "before",
      "after",
      "never",
      "at_most",
    ]),
    value: z.string().trim().max(200),
  })
  .strict()
  .refine(({ field, operator }) => OPERATORS[field].includes(operator))
  .refine(({ field, operator, value }) => {
    if (operator === "never") return true;
    if (operator === "before" || operator === "after") return z.iso.date().safeParse(value).success;
    return field === "users" ? /^\d{1,6}$/.test(value) : value.length > 0;
  });
export const criteriaSchema = (tool: AdminTool) =>
  z
    .array(criterion.refine(({ field }) => TOOL_FIELDS[tool].includes(field)))
    .min(1)
    .max(MAX_CRITERIA);

const fold = (text: string) => text.toLocaleLowerCase("tr").normalize("NFC");

/** All criteria have to hold. A value nobody knows matches no comparison with it. */
export function matches(
  item: AdminToolItem,
  criteria: readonly Criterion[],
  timeZone: string,
): boolean {
  return criteria.every(({ field, operator, value }) => {
    const held = item[field];
    if (operator === "never") return held === null;
    if (operator === "before" || operator === "after") {
      if (typeof held !== "string") return false;
      const at = Date.parse(held);
      return operator === "before"
        ? at < startOfZonedDay(value, timeZone)
        : at >= startOfZonedDay(addDays(value, 1), timeZone);
    }
    if (field === "users") {
      if (held === null) return false;
      return operator === "is" ? held === Number(value) : Number(held) <= Number(value);
    }
    if (operator === "contains" || operator === "not_contains")
      return fold(String(held ?? "")).includes(fold(value)) === (operator === "contains");
    if (field === "name" || field === "folder") return fold(String(held ?? "")) === fold(value);
    return (held === value) === (operator === "is");
  });
}
