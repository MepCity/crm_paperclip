import { z } from "zod";
import type { FieldDefinition } from "../records/contract";
import { isMadeModule, type MadeModuleName } from "../records/made-modules";
import type { CreateRecordAction, UpdateRecordsAction } from "./connected/model";
import { criteriaFromPattern, type RuleCriteria } from "./pattern";

/** Record modules a rule can watch, by the API name the record service uses. */
export const AUTOMATION_MODULES = [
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
] as const;
export type AutomationModule = (typeof AUTOMATION_MODULES)[number] | MadeModuleName;
/** Whether rules can watch the module; that the organization has it, its record service says. */
export const isAutomationModule = (module: unknown): module is AutomationModule =>
  typeof module === "string" &&
  ((AUTOMATION_MODULES as readonly string[]).includes(module) || isMadeModule(module));
export const automationModuleSchema = z.custom<AutomationModule>(isAutomationModule);

const TASK_PARENT_FIELD: Readonly<Record<string, "Who_Id" | "What_Id">> = {
  Leads: "Who_Id",
  Contacts: "Who_Id",
  Accounts: "What_Id",
  Deals: "What_Id",
  Products: "What_Id",
  Quotes: "What_Id",
  Sales_Orders: "What_Id",
  Purchase_Orders: "What_Id",
  Invoices: "What_Id",
  Vendors: "What_Id",
  Partner_Companies: "What_Id",
  Projects: "What_Id",
  Campaigns: "What_Id",
  Cases: "What_Id",
  Solutions: "What_Id",
};
/** Tasks are not made for tasks, and an activity cannot be the parent of a task. */
export const taskParentField = (module: string): "Who_Id" | "What_Id" | undefined =>
  isMadeModule(module) ? "What_Id" : TASK_PARENT_FIELD[module];

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().min(1).max(max);
const fieldName = z.string().min(1).max(100);
const plainValue = z.union([z.string().max(32_000), z.number().finite(), z.boolean(), z.null()]);

/** A value a rule or a decision writes; pick lists with several choices hold a list, lookups a record. */
export const fieldUpdateValueSchema = z.union([
  plainValue,
  z.array(z.string().max(255)).max(200),
  z.strictObject({
    id: z.string().min(1).max(64),
    module: z.string().min(1).max(100),
    name: z.string().max(1000).optional(),
  }),
]);

export const criteriaSchema = z.object({
  rows: z
    .array(
      z.object({
        field: fieldName,
        comparator: z.enum([
          "equal",
          "not_equal",
          "contains",
          "not_contains",
          "starts_with",
          "ends_with",
          "is_empty",
          "is_not_empty",
          "less_than",
          "less_equal",
          "greater_than",
          "greater_equal",
          "between",
          "not_between",
        ]),
        value: z.union([plainValue, z.array(plainValue).max(200)]),
      }),
    )
    .min(1)
    .max(25),
  pattern: z.string().min(1).max(500),
});

const unit = z.enum(["minutes", "hours", "days", "business_days", "weeks", "months"]);
const amount = z.number().int().min(0).max(1000);

export const triggerSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("record"),
    on: z.enum(["create", "edit", "create_or_edit", "delete"]),
    /** False runs an edit rule only the first time it matches a record. */
    repeat: z.boolean(),
  }),
  z.object({
    kind: z.literal("field"),
    match: z.enum(["any", "all"]),
    fields: z
      .array(z.object({ field: fieldName, to: plainValue.optional() }))
      .min(1)
      .max(10),
    repeat: z.boolean(),
  }),
  z.object({ kind: z.literal("note") }),
  z.object({
    kind: z.literal("date"),
    field: fieldName,
    amount,
    unit,
    direction: z.enum(["before", "on", "after"]),
    /** Local time of day; used when the field is a day, or to override the field's own time. */
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable(),
    recurrence: z.enum(["once", "monthly", "yearly"]),
  }),
]);

export const recipientSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("record_owner") }),
  z.object({ kind: z.literal("trigger_user") }),
  z.object({ kind: z.enum(["user", "role", "group"]), id }),
]);

export const TASK_DUE_DAYS_MIN = -365;
export const TASK_DUE_DAYS_MAX = 365;
export const taskDueDaysSchema = z
  .number()
  .int()
  .min(TASK_DUE_DAYS_MIN)
  .max(TASK_DUE_DAYS_MAX)
  .nullable();

export const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("field_update"), field: fieldName, value: fieldUpdateValueSchema }),
  z.object({
    kind: z.literal("create_task"),
    subject: text(255),
    dueInDays: taskDueDaysSchema,
    /** What `dueInDays` counts; days when absent. */
    dueUnit: z.enum(["days", "business_days", "months"]).optional(),
    /** A reminder this many days before the due date, at a time of the organization. */
    remind: z
      .object({
        daysBefore: z.number().int().min(0).max(365),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        by: z.enum(["POPUP", "EMAIL", "EMAILANDPOPUP"]),
      })
      .optional(),
    priority: z.string().max(120).nullable(),
    status: z.string().max(120).nullable(),
    /** Null gives the task to the record's owner. */
    ownerId: id.nullable(),
    notifyAssignee: z.boolean().optional(),
    description: z.string().max(4000),
  }),
  z.object({ kind: z.literal("add_tags"), tags: z.array(text(25)).min(1).max(10) }),
  z.object({
    kind: z.literal("assign_owner"),
    to: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("user"), id }),
      z.object({ kind: z.literal("rule"), id }),
    ]),
  }),
  z.object({
    kind: z.literal("notification"),
    recipients: z.array(recipientSchema).min(1).max(20),
    message: text(500),
  }),
  z
    .object({
      kind: z.literal("email"),
      recipients: z.array(recipientSchema).min(1).max(20),
      /** Empty only when a template brings its own. */
      subject: z.string().trim().max(255),
      body: z.string().max(10_000),
      /** An email template of the rule's module; it is used instead of the two texts. */
      templateId: z.uuid().optional(),
    })
    .refine(({ subject, templateId }) => subject !== "" || templateId !== undefined, {
      path: ["subject"],
    }),
  z.object({
    kind: z.literal("webhook"),
    method: z.enum(["POST", "PUT", "GET", "DELETE"]),
    url: z.url({ protocol: /^https?$/ }).max(2000),
    /** Fields sent besides the module and the record id. */
    fields: z.array(fieldName).max(50),
    /** Fixed values sent as well; they do not replace the module, the id or a field. */
    parameters: z
      .array(z.object({ name: text(100), value: z.string().max(1000) }))
      .max(20)
      .optional(),
  }),
  z.object({
    kind: z.literal("function"),
    functionId: z.uuid(),
    /** Arguments left out start with their defaults. */
    arguments: z
      .array(
        z.object({
          name: z.string().min(1).max(50),
          from: z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("field"), field: fieldName }),
            z.object({ kind: z.literal("record") }),
            z.object({ kind: z.literal("value"), value: z.json() }),
          ]),
        }),
      )
      .max(20),
    /** The administrator with whose rights it runs. Set when the rule is saved, never by a request. */
    runAs: id.optional(),
  }),
  /** It gets the module and the id of the record, and runs for whoever published it. */
  z.object({ kind: z.literal("circuit"), circuitId: z.uuid() }),
]);

/** An action kept on the Actions page; it is read when a run starts, so a change reaches every user. */
export const savedActionSchema = z.object({ kind: z.literal("saved"), actionId: z.uuid() });
/** What a rule holds: an action of its own, or the name of one that is kept by itself. */
export const actionItemSchema = z.discriminatedUnion("kind", [
  savedActionSchema,
  ...actionSchema.options,
]);

/** Without the action itself, which is checked against its module's fields. */
export const savedActionInputSchema = z.object({
  module: automationModuleSchema,
  name: text(120),
  description: z.string().trim().max(1000),
  action: actionSchema,
});

const scheduledSchema = z.object({
  id,
  amount,
  unit,
  /** `trigger` counts from the event; otherwise from this date field of the record. */
  from: z.string().min(1).max(100),
  direction: z.enum(["before", "after"]),
  actions: z.array(actionItemSchema).min(1).max(15),
});

const branchSchema = z
  .object({
    criteria: criteriaSchema.nullable(),
    actions: z.array(actionItemSchema).max(15),
    scheduled: z.array(scheduledSchema).max(5),
  })
  .refine((branch) => branch.actions.length + branch.scheduled.length > 0, {
    message: "Add at least one action.",
    path: ["actions"],
  });

export const workflowInputSchema = z.object({
  module: automationModuleSchema,
  name: text(120),
  description: z.string().trim().max(4000),
  active: z.boolean(),
  trigger: triggerSchema,
  branches: z.array(branchSchema).min(1).max(20),
});

export const assignmentInputSchema = z.object({
  module: automationModuleSchema,
  name: text(255),
  description: z.string().trim().max(4000),
  active: z.boolean(),
  entries: z
    .array(
      z.object({
        id,
        criteria: criteriaSchema.nullable(),
        recipients: z
          .array(z.object({ kind: z.enum(["user", "role", "group"]), id }))
          .min(1)
          .max(50),
      }),
    )
    .max(50),
  defaultOwnerId: id.nullable(),
});

export type RuleTrigger = z.infer<typeof triggerSchema>;
export type RuleAction = z.infer<typeof actionSchema>;
export type SavedReference = z.infer<typeof savedActionSchema>;
export type ActionItem = z.infer<typeof actionItemSchema>;
export type SavedActionInput = z.infer<typeof savedActionInputSchema>;
export type RuleRecipient = z.infer<typeof recipientSchema>;
export type ScheduledActions = z.infer<typeof scheduledSchema>;
export type RuleBranch = z.infer<typeof branchSchema>;
export type OffsetUnit = z.infer<typeof unit>;
export type WorkflowRuleInput = z.infer<typeof workflowInputSchema>;
export type AssignmentRuleInput = z.infer<typeof assignmentInputSchema>;
export type AssignmentEntryInput = AssignmentRuleInput["entries"][number];
export type AssignmentRecipient = AssignmentEntryInput["recipients"][number];

interface Stored {
  id: string;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}
export type StoredWorkflowRule = WorkflowRuleInput & Stored & { position: number };
export type StoredAssignmentRule = AssignmentRuleInput & Stored;
export type StoredAction = SavedActionInput & Stored;

/** Something that names a saved action. */
export interface ActionUse {
  kind: "workflow" | "blueprint" | "connected" | "approval";
  id: string;
  name: string;
}
export interface ActionUsage {
  total: number;
  failed: number;
  notSent: number;
  lastRunAt: string | null;
}
/** An action written inside a workflow rule, and where it stands. */
export interface InlineAction {
  rule: { id: string; name: string; revision: number };
  module: AutomationModule;
  place: ActionPlace;
  action: RuleAction;
}
export interface ActionPlace {
  branch: number;
  /** Position of the scheduled block; null for what is done at once. */
  scheduled: number | null;
  index: number;
}

export type RunStatus = "scheduled" | "pending" | "done" | "failed" | "not_sent" | "skipped";
/** Why something was not done; the interface has a sentence for each. */
export type RunReason =
  | "default_sender_unavailable"
  | "mail_sending_closed"
  | "recipient_not_allowed"
  | "mail_sending_changed"
  | "mail_not_permitted"
  | "no_mail_account"
  | "delivery_off"
  | "processing_stopped"
  | "blocked_address"
  | "approval_lock"
  | "record_gone"
  | "already_set"
  | "no_recipient"
  | "no_match"
  | "rule_off"
  | "date_empty"
  | "loop_limit"
  | "interrupted"
  /** The function waits for its turn, runs, or ended with an error. */
  | "function_waiting"
  | "function_failed"
  | "function_gone"
  /** The circuit was deleted or switched off, or too many runs are under way. */
  | "circuit_gone"
  | "too_many_runs"
  /** A masked value would be copied to a field that more people can read. */
  | "masked_copy"
  /** The saved action was deleted while something still named it. */
  | "action_gone"
  /** The module belongs to an app that is not installed (ADR 0059). */
  | "app_removed"
  | "error";
export type ActionState = "pending" | "started" | "done" | "failed" | "not_sent" | "skipped";
export interface RunAction {
  /** A name alone when the saved action behind it was gone. */
  action: ActionItem | CreateRecordAction | UpdateRecordsAction;
  /** The saved action this one was read from, as it was called then. */
  saved?: { id: string; name: string };
  state: ActionState;
  reason?: RunReason;
  detail?: string;
  /** The run in the function's own history. */
  functionRunId?: string;
  /** The run in the history of circuits. */
  circuitRunId?: string;
}
export type RunTrigger =
  | "create"
  | "edit"
  | "field"
  | "delete"
  | "note"
  | "date"
  /** A blueprint transition; its actions belong to no rule. */
  | "transition"
  /** The save button of a wizard; as above. */
  | "wizard"
  | "approval";
export interface AutomationRun {
  id: string;
  /** Null for the actions of a blueprint or a wizard; `ruleName` is its name then. */
  ruleId: string | null;
  ruleName: string;
  module: string;
  recordId: string;
  recordLabel: string;
  trigger: RunTrigger;
  /** Zero-based index of the condition that matched. */
  branch: number;
  status: RunStatus;
  reason: RunReason | null;
  actions: readonly RunAction[];
  scheduled: boolean;
  dueAt: string | null;
  createdAt: string;
  finishedAt: string | null;
}

const WRITABLE_TYPES = [
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "picklist",
  "boolean",
  "integer",
  "bigint",
  "currency",
  "double",
  "date",
  "datetime",
  "ownerlookup",
  "multiselectpicklist",
];

/**
 * Fields a rule or a decision may write: editable on the record form and holding one plain value
 * or a set of choices. Lookups the organization added can be set to one record.
 */
export const isRuleWritable = (field: FieldDefinition): boolean =>
  !field.readOnly &&
  field.views.edit &&
  (!field.acceptsJsonArray || field.dataType === "multiselectpicklist") &&
  (WRITABLE_TYPES.includes(field.dataType) ||
    (field.custom === true && field.dataType === "lookup"));

/** The tree the record engine evaluates; null matches every record. */
export const criteriaTree = (criteria: RuleCriteria | null) =>
  criteria ? criteriaFromPattern(criteria) : null;
