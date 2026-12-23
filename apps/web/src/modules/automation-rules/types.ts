import type {
  AutomationModule,
  AutomationRun,
  RuleAction,
  StoredAssignmentRule,
  StoredWorkflowRule,
} from "@crm/core/automation/model";
import type { StoredFunction } from "@crm/core/functions/model";
import type { FieldDefinition } from "@crm/core/records";

export interface Named {
  id: string;
  name: string;
}

/** What an editor offers to choose from. */
export interface EditorChoices {
  module: AutomationModule;
  fields: readonly FieldDefinition[];
  users: readonly Named[];
  roles: readonly Named[];
  groups: readonly Named[];
  assignmentRules: readonly Named[];
  /** Active email templates of the module that the person may use. */
  emailTemplates: readonly Named[];
  /** Task fields whose choices a new task can take. */
  taskFields: readonly FieldDefinition[];
  /** Actions of the module that are kept by themselves. */
  savedActions?: readonly (Named & { kind: RuleAction["kind"] })[];
  /** Functions written for workflow rules; only administrators, who may choose them, get any. */
  functions?: readonly Pick<StoredFunction, "id" | "name" | "arguments">[];
  /** Published circuits, for administrators as well. */
  circuits?: readonly Named[];
}

/** Failed calls name the problem; `fields` maps a place in the rule to error codes. */
export type RuleResult<T = null> =
  | { ok: true; value: T }
  | {
      ok: false;
      code: "invalid" | "conflict" | "forbidden" | "error";
      fields?: Readonly<Record<string, readonly string[]>>;
    };

export type RunsResult = RuleResult<readonly AutomationRun[]>;
export type WorkflowRow = StoredWorkflowRule;
export type AssignmentRow = StoredAssignmentRule;
