import type { ActionItem, RuleBranch, RuleTrigger } from "@crm/core/automation";
import { joinedPattern } from "@crm/core/automation/pattern";
import { type FieldErrors, isAppError, ValidationError } from "@crm/core/errors";
import { z } from "zod";
import { type MessageKey, translator } from "@/i18n/catalogs";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { brief } from "./brief";

/**
 * Rules and actions as clients write and read them. The two forms are the same, so that a model can
 * read a rule, change a part and send it back. What it must not see stands there as `kept`.
 */

const fieldName = z.string().min(1).max(100).describe("API name of a field of the rule's module.");
const scalar = z.union([z.string().max(32_000), z.number(), z.boolean()]);
const idText = z.string().min(1).max(64);

export const conditionsInput = z
  .strictObject({
    conditions: z
      .array(
        z.strictObject({
          field: fieldName,
          operator: z.enum([
            ...["equal", "not_equal", "contains", "not_contains", "starts_with", "ends_with"],
            ...["less_than", "less_equal", "greater_than", "greater_equal"],
            ...["between", "not_between", "is_empty", "is_not_empty"],
          ] as [Comparator, ...Comparator[]]),
          value: z
            .union([scalar, z.array(scalar).max(200)])
            .optional()
            .describe(
              "Text for texts and for the name of a looked-up record; stored value, or a list of them, for pick lists; user id for owners; a number; true or false; YYYY-MM-DD for dates, which know equal, not_equal, less_than, greater_than and between. [from, to] with between. Nothing with is_empty and is_not_empty.",
            ),
        }),
      )
      .min(1)
      .max(25),
    pattern: z
      .string()
      .max(500)
      .optional()
      .describe(
        'How the numbered conditions combine, for example "(1 and 2) or 3". Every number once; and/or are mixed with brackets only. Without it all have to be met.',
      ),
  })
  .describe("Which records it is for.");
type Comparator = NonNullable<RuleBranch["criteria"]>["rows"][number]["comparator"];
type Conditions = z.output<typeof conditionsInput>;

const unit = z.enum(["minutes", "hours", "days", "business_days", "weeks", "months"]);
const amount = z.number().int().min(0).max(1000);

export const triggerInput = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("record").describe("When a record is created, edited or deleted."),
      on: z.enum(["create", "edit", "create_or_edit", "delete"]),
      repeat: z
        .boolean()
        .default(true)
        .describe("false: on edits only the first time a record meets the conditions."),
    }),
    z.strictObject({
      kind: z.literal("field").describe("When fields of a record get another value."),
      fields: z
        .array(
          z.strictObject({
            field: fieldName,
            to: scalar.nullable().optional().describe("Only when it becomes this value."),
          }),
        )
        .min(1)
        .max(10),
      match: z.enum(["any", "all"]).default("any"),
      repeat: z.boolean().default(true),
    }),
    z.strictObject({ kind: z.literal("note").describe("When a note is added to a record.") }),
    z.strictObject({
      kind: z.literal("date").describe("Before, on or after the day in a date field."),
      field: fieldName,
      direction: z.enum(["before", "on", "after"]).default("on"),
      amount: amount.default(0),
      unit: unit.default("days"),
      time: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .nullable()
        .default(null)
        .describe('Time of day such as "09:00" in the time zone of the organization.'),
      recurrence: z.enum(["once", "monthly", "yearly"]).default("once"),
    }),
  ])
  .describe("What starts the rule.");

export const recipientsInput = z
  .array(
    z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("record_owner") }),
      z.strictObject({ kind: z.literal("trigger_user").describe("Who changed the record.") }),
      z.strictObject({ kind: z.literal("user"), id: idText }),
      z.strictObject({ kind: z.literal("role"), id: idText }),
      z.strictObject({ kind: z.literal("group"), id: idText }),
    ]),
  )
  .min(1)
  .max(20)
  .describe("People of the organization; ids from getWorkflowConfigurations.");
export const recipientsBrief = brief(
  recipientsInput,
  z.array(
    z.looseObject({
      kind: z.enum(["record_owner", "trigger_user", "user", "role", "group"]),
      id: z.string().optional(),
    }),
  ),
  "People of the organization. user, role and group need an id (getWorkflowConfigurations).",
);

/** The parts of the actions that also have tools of their own. */
export const fieldUpdateShape = {
  field: fieldName,
  value: z
    .union([
      scalar,
      z.null(),
      z.array(z.string().max(255)).max(200),
      z.strictObject({ id: idText, module: idText, name: z.string().max(1000).optional() }),
    ])
    .describe(
      'The new value: stored value of a pick list, a list of them where several can be chosen, user id for the owner, YYYY-MM-DD for a date, {"id":"…","module":"Accounts"} for a lookup. null empties the field.',
    ),
};
export const emailShape = {
  to: recipientsInput,
  subject: z.string().trim().max(255).optional(),
  body: z.string().max(10_000).optional(),
  template_id: brief(z.uuid(), z.string(), "Instead of subject and body.").optional(),
};
const merge = `Values of the record can stand in it as \${API_Name}.`;
export const taskShape = {
  subject: z.string().trim().min(1).max(255).describe(merge),
  description: z.string().max(4000).default("").describe(merge),
  due_in_days: z
    .number()
    .int()
    .min(-365)
    .max(365)
    .nullable()
    .default(null)
    .describe("Days from the start of the rule. null: no due date."),
  due_unit: z
    .enum(["days", "business_days"])
    .optional()
    .describe("What due_in_days counts; days when left out."),
  notify_assignee: z.boolean().optional().describe("Tell the owner of the task about it."),
  priority: z.string().max(120).nullable().default(null),
  status: z.string().max(120).nullable().default(null),
  owner_id: idText.nullable().default(null).describe("User id. null: the owner of the record."),
};

const actionInput = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("field_update"), ...fieldUpdateShape }),
  z.strictObject({ kind: z.literal("create_task"), ...taskShape }),
  z.strictObject({
    kind: z.literal("add_tags"),
    tags: z.array(z.string().trim().min(1).max(25)).min(1).max(10),
  }),
  z.strictObject({
    kind: z.literal("assign_owner"),
    to: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("user"), id: idText }),
      z.strictObject({ kind: z.literal("rule").describe("An assignment rule."), id: idText }),
    ]),
  }),
  z.strictObject({
    kind: z.literal("notification").describe("A message inside the CRM."),
    to: recipientsInput,
    message: z.string().trim().min(1).max(500).describe(merge),
  }),
  z.strictObject({ kind: z.literal("email"), ...emailShape }),
  z.strictObject({
    kind: z
      .literal("saved")
      .describe("An action made with createWebhooks, createFieldUpdates and the like."),
    action_id: z.uuid(),
  }),
  z.strictObject({
    kind: z
      .literal("kept")
      .describe(
        "In an update: the action that stands at this place of the rule now, exactly as it is. getWorkflowRuleById shows webhooks, functions and circuits of a rule this way.",
      ),
    place: z.string().max(20),
    is: z.string().max(20).optional().describe("Only for reading."),
  }),
]);
type ActionInput = z.output<typeof actionInput>;
const actionsInput = z.array(actionInput).max(15);

export const branchesInput = z
  .array(
    z.strictObject({
      when: conditionsInput
        .nullable()
        .default(null)
        .describe("Conditions of this branch. null: every record; only the last branch may."),
      actions: actionsInput.default([]).describe("Done at once, in this order."),
      scheduled: z
        .array(
          z.strictObject({
            id: z.string().max(64).optional().describe("As read; leave it out for a new one."),
            amount,
            unit,
            direction: z.enum(["before", "after"]).default("after"),
            from: z
              .string()
              .min(1)
              .max(100)
              .default("trigger")
              .describe('"trigger" for the start of the rule, or a date field of the record.'),
            actions: actionsInput.min(1),
          }),
        )
        .max(5)
        .default([])
        .describe("Done later."),
    }),
  )
  .min(1)
  .max(20)
  .describe("The first branch whose conditions a record meets is done, the others are not.");

/** How clients see the two in the tools that write rules; the whole of it is in `ruleShapes`. */
export const triggerBrief = brief(
  triggerInput,
  z.looseObject({ kind: z.enum(["record", "field", "note", "date"]) }),
  'One of {"kind":"record","on":"create"} (or edit, create_or_edit, delete), {"kind":"field","fields":[{"field":"City"}]}, {"kind":"note"}, {"kind":"date","field":"Closing_Date","direction":"before","amount":2,"unit":"days"}.',
);
export const branchesBrief = brief(
  branchesInput,
  z.array(
    z.looseObject({
      when: z.looseObject({}).nullable().optional(),
      actions: z.array(z.looseObject({ kind: z.string() })).optional(),
      scheduled: z.array(z.looseObject({})).optional(),
    }),
  ),
  "Only the first branch whose conditions (when) a record meets is done. Actions have a kind: field_update, create_task, add_tags, assign_owner, notification, email, saved or kept. Every key is under shapes in getWorkflowConfigurations.",
);

/** The exact form of trigger and branches, made from the schemas that check them. */
export const ruleShapes = () => {
  const { $schema: _, ...shapes } = z.toJSONSchema(
    z.strictObject({ trigger: triggerInput, branches: branchesInput }),
    { io: "input", reused: "ref" },
  );
  return shapes;
};
type BranchInput = z.output<typeof branchesInput>[number];

const placeName = (branch: number, scheduled: number | null, index: number) =>
  scheduled === null ? `${branch}.${index}` : `${branch}.s${scheduled}.${index}`;

function actionAt(branches: readonly RuleBranch[], place: string): ActionItem | undefined {
  const [, branch, scheduled, index] = /^(\d+)(?:\.s(\d+))?\.(\d+)$/.exec(place) ?? [];
  const part = branches[Number(branch)];
  return (scheduled === undefined ? part : part?.scheduled[Number(scheduled)])?.actions[
    Number(index)
  ];
}

const emailAction = ({
  to,
  subject = "",
  body = "",
  template_id: templateId,
}: Pick<Extract<ActionInput, { kind: "email" }>, keyof typeof emailShape>) =>
  ({
    ...{ kind: "email" as const, recipients: to },
    ...(templateId ? { subject: "", body: "", templateId } : { subject, body }),
  }) satisfies ActionItem;
const taskAction = (
  task: Pick<Extract<ActionInput, { kind: "create_task" }>, keyof typeof taskShape>,
) =>
  ({
    kind: "create_task" as const,
    subject: task.subject,
    description: task.description,
    dueInDays: task.due_in_days,
    ...(task.due_unit === "business_days" ? { dueUnit: task.due_unit } : {}),
    ...(task.notify_assignee ? { notifyAssignee: true } : {}),
    priority: task.priority,
    status: task.status,
    ownerId: task.owner_id,
  }) satisfies ActionItem;
export const storedAction = { email: emailAction, task: taskAction };

function toAction(action: ActionInput, before: readonly RuleBranch[]): ActionItem {
  switch (action.kind) {
    case "field_update":
    case "add_tags":
    case "assign_owner":
      return action;
    case "create_task":
      return taskAction(action);
    case "notification":
      return { kind: action.kind, recipients: action.to, message: action.message };
    case "email":
      return emailAction(action);
    case "saved":
      return { kind: "saved", actionId: action.action_id };
    case "kept": {
      const kept = actionAt(before, action.place);
      if (!kept)
        throw new ValidationError({
          branches: [
            `No action of the stored rule stands at "${action.place}". getWorkflowRuleById gives the places.`,
          ],
        });
      return kept;
    }
  }
}

function toCriteria({ conditions, pattern }: Conditions): NonNullable<RuleBranch["criteria"]> {
  return {
    rows: conditions.map(({ field, operator, value }) => {
      const empty = operator === "is_empty" || operator === "is_not_empty";
      if (!empty && value === undefined)
        throw new ValidationError({ conditions: [`The condition on "${field}" needs a value.`] });
      return { field, comparator: operator, value: empty ? null : (value ?? null) };
    }),
    pattern: pattern?.trim() || joinedPattern(conditions.length, "and"),
  };
}

/** The branches as the service stores them; `before` are those of the rule that is changed. */
export const toBranches = (
  branches: readonly BranchInput[],
  before: readonly RuleBranch[] = [],
): RuleBranch[] =>
  branches.map(({ when, actions, scheduled }) => ({
    criteria: when && toCriteria(when),
    actions: actions.map((action) => toAction(action, before)),
    scheduled: scheduled.map(({ id, actions: later, ...timing }) => ({
      ...timing,
      id: id ?? crypto.randomUUID(),
      actions: later.map((action) => toAction(action, before)),
    })),
  }));

export function toTrigger(trigger: z.output<typeof triggerInput>): RuleTrigger {
  if (trigger.kind !== "field") return trigger;
  // An absent value and an undefined one are the same to a reader, not to every check.
  const fields = trigger.fields.map(({ field, to }) =>
    to === undefined ? { field } : { field, to },
  );
  return { ...trigger, fields };
}

/** An action for an answer. What can hold a secret or runs code is named, never shown. */
export function shownAction(action: ActionItem, place: string): object {
  switch (action.kind) {
    case "create_task":
      return {
        kind: action.kind,
        subject: action.subject,
        description: action.description,
        due_in_days: action.dueInDays,
        ...(action.dueUnit && action.dueUnit !== "days" ? { due_unit: action.dueUnit } : {}),
        ...(action.notifyAssignee ? { notify_assignee: true } : {}),
        priority: action.priority,
        status: action.status,
        owner_id: action.ownerId,
      };
    case "notification":
      return { kind: action.kind, to: action.recipients, message: action.message };
    case "email":
      return {
        ...{ kind: action.kind, to: action.recipients },
        ...(action.templateId
          ? { template_id: action.templateId }
          : { subject: action.subject, body: action.body }),
      };
    case "saved":
      return { kind: action.kind, action_id: action.actionId };
    case "webhook":
    case "function":
    case "circuit":
      return { kind: "kept", place, is: action.kind };
    default:
      return action;
  }
}

export const shownBranches = (branches: readonly RuleBranch[]) =>
  branches.map(({ criteria, actions, scheduled }, branch) => ({
    when: criteria && {
      conditions: criteria.rows.map(({ field, comparator, value }) => ({
        ...{ field, operator: comparator },
        ...(value === null ? {} : { value }),
      })),
      pattern: criteria.pattern,
    },
    actions: actions.map((action, index) => shownAction(action, placeName(branch, null, index))),
    scheduled: scheduled.map((block, at) => ({
      ...block,
      actions: block.actions.map((action, index) =>
        shownAction(action, placeName(branch, at, index)),
      ),
    })),
  }));

const problems = (code: string) => {
  const key = code.startsWith("pattern_") ? "pattern" : code;
  const text = translator("en")(`automation.problem.${key}` as MessageKey);
  return text || code;
};

/** The service names what is wrong by a code for its page; a model gets the sentence of the page. */
export async function explained<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!isAppError(error) || error.code !== "validation") throw error;
    const { fieldErrors } = error as ValidationError;
    const texts: FieldErrors = {};
    for (const [place, codes] of Object.entries(fieldErrors))
      texts[place.replace(/\.criteria$/, ".when")] = codes.map((code) =>
        /^[a-z_]+$/.test(code) ? problems(code) : code,
      );
    throw new ValidationError(texts, "The CRM did not accept this. Change these parts:");
  }
}

/** The service stores ids as they come; one that nobody has would make an action do nothing. */
export function checkPeople(actions: readonly ActionItem[], choices: EditorChoices): void {
  const { users, roles, groups, assignmentRules, taskFields, fields } = choices;
  const wrong: string[] = [];
  const has = (list: readonly { id: string }[], id: string | null | undefined, what: string) => {
    if (id && !list.some((one) => one.id === id)) wrong.push(`There is no ${what} "${id}".`);
  };
  const lists = { user: users, role: roles, group: groups };
  const option = (name: string, value: string | null) => {
    const options = taskFields.find(({ apiName }) => apiName === name)?.picklist ?? [];
    if (value && !options.some(({ storedValue }) => storedValue === value))
      wrong.push(
        `"${value}" is no ${name.toLowerCase()} of a task: ${options.map((one) => one.storedValue).join(", ")}.`,
      );
  };
  for (const action of actions) {
    if (action.kind === "email" || action.kind === "notification") {
      for (const person of action.recipients)
        if ("id" in person) has(lists[person.kind], person.id, person.kind);
    } else if (action.kind === "assign_owner")
      has(
        action.to.kind === "user" ? users : assignmentRules,
        action.to.id,
        action.to.kind === "user" ? "user" : "active assignment rule",
      );
    else if (action.kind === "create_task") {
      has(users, action.ownerId, "user");
      option("Priority", action.priority);
      option("Status", action.status);
    } else if (
      action.kind === "field_update" &&
      typeof action.value === "string" &&
      fields.find(({ apiName }) => apiName === action.field)?.dataType === "ownerlookup"
    )
      has(users, action.value, "user");
  }
  if (wrong.length)
    throw new ValidationError({ actions: [...wrong, "getWorkflowConfigurations gives the ids."] });
}
