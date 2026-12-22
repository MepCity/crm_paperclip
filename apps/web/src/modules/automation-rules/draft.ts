import type { RuleAction, RuleBranch } from "@crm/core/automation/model";
import type { RuleCriteria } from "@crm/core/automation/pattern";
import type { FieldValue } from "@crm/core/records";
import {
  type CriteriaRow,
  needsNoValue,
  needsRange,
} from "@/components/records/criteria/criteria-draft";

/** Rows being edited; `all` ignores them and matches every record. */
export interface ConditionDraft {
  all: boolean;
  rows: readonly CriteriaRow[];
  pattern: string;
}
/** Actions keep a stable key while the list around them changes. */
export interface ActionDraft {
  key: string;
  action: RuleAction;
}
export interface ScheduledDraft extends Omit<RuleBranch["scheduled"][number], "actions"> {
  actions: readonly ActionDraft[];
}
export interface BranchDraft {
  key: string;
  condition: ConditionDraft;
  actions: readonly ActionDraft[];
  scheduled: readonly ScheduledDraft[];
}

export const newKey = () => crypto.randomUUID();

export function conditionDraft(criteria: RuleCriteria | null): ConditionDraft {
  if (!criteria) return { all: true, rows: [], pattern: "" };
  return {
    all: false,
    pattern: criteria.pattern,
    rows: criteria.rows.map((row, index) => {
      const [value, valueTo] = (Array.isArray(row.value) ? row.value : [row.value]) as FieldValue[];
      return {
        id: index + 1,
        field: row.field,
        comparator: row.comparator,
        value: value ?? null,
        valueTo: valueTo ?? null,
      };
    }),
  };
}

export function conditionCriteria({ all, rows, pattern }: ConditionDraft): RuleCriteria | null {
  if (all) return null;
  return {
    pattern,
    rows: rows.map(({ field, comparator, value, valueTo }) => ({
      field,
      comparator,
      value: needsNoValue(comparator) ? null : needsRange(comparator) ? [value, valueTo] : value,
    })) as RuleCriteria["rows"],
  };
}

const actionDrafts = (actions: readonly RuleAction[]) =>
  actions.map((action) => ({ key: newKey(), action }));

export const branchDraft = (branch: RuleBranch): BranchDraft => ({
  key: newKey(),
  condition: conditionDraft(branch.criteria as RuleCriteria | null),
  actions: actionDrafts(branch.actions),
  scheduled: branch.scheduled.map((scheduled) => ({
    ...scheduled,
    actions: actionDrafts(scheduled.actions),
  })),
});

export const emptyBranch = (all: boolean): BranchDraft => ({
  key: newKey(),
  condition: { all, rows: [], pattern: "" },
  actions: [],
  scheduled: [],
});

export const branchInput = ({ condition, actions, scheduled }: BranchDraft): RuleBranch =>
  ({
    criteria: conditionCriteria(condition),
    actions: actions.map(({ action }) => action),
    scheduled: scheduled.map((item) => ({
      ...item,
      actions: item.actions.map(({ action }) => action),
    })),
  }) as RuleBranch;

export function newAction(kind: RuleAction["kind"]): RuleAction {
  switch (kind) {
    case "field_update":
      return { kind, field: "", value: null };
    case "create_task":
      return {
        kind,
        subject: "",
        dueInDays: 0,
        priority: null,
        status: null,
        ownerId: null,
        description: "",
      };
    case "add_tags":
      return { kind, tags: [] };
    case "assign_owner":
      return { kind, to: { kind: "user", id: "" } };
    case "notification":
      return { kind, recipients: [{ kind: "record_owner" }], message: "" };
    case "email":
      return { kind, recipients: [{ kind: "record_owner" }], subject: "", body: "" };
    case "webhook":
      return { kind, method: "POST", url: "", fields: [] };
  }
}
