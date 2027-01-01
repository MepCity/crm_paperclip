import type { AuditAction } from "@crm/core/audit-log";
import {
  isAutomationModule,
  isRuleWritable,
  type StoredWorkflowRule,
  type WorkflowRuleInput,
} from "@crm/core/automation";
import { ConflictError, ValidationError } from "@crm/core/errors";
import { z } from "zod";
import { getAutomationRules } from "@/lib/automation";
import { loadChoices } from "@/modules/automation-rules/load";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { noteSettings } from "@/server/audit-log/record";
import { workflowMailLimits } from "@/server/mail/workflow";
import { defineTool, fittingRows, type ToolContext } from "../tool";
import { brief } from "./brief";
import { moduleName } from "./module-setup";
import { readModule } from "./modules";
import { requireRight } from "./rights";
import { everyAction, ruleCheck } from "./rule-check";
import {
  branchesBrief,
  branchesInput,
  checkPeople,
  explained,
  ruleShapes,
  shownBranches,
  toBranches,
  toTrigger,
  triggerBrief,
  triggerInput,
} from "./rule-shape";

export const revisionInput = z
  .number()
  .int()
  .min(1)
  .describe("As you read it; refused when somebody changed it since.");
const ruleId = z.string().min(1).max(64).describe("Id of a workflow rule.");
const ruleName = z.string().trim().min(1).max(120).describe("Unique in the module.");
const RUNS = 20;
const AGAIN = "As in postWorkflowRule.";

/** A module that rules can watch, and what its rules can choose from. */
export async function ruleModule(tools: ToolContext, name: string): Promise<EditorChoices> {
  await requireRight(tools, "manageAutomation");
  const { apiName } = await readModule(tools, name);
  if (!isAutomationModule(apiName))
    throw new ValidationError({ module: [`Workflow rules cannot watch ${apiName}.`] });
  return loadChoices(tools.ctx, apiName);
}

const note = (
  { ctx }: ToolContext,
  action: AuditAction,
  { id, name, module }: Pick<StoredWorkflowRule, "id" | "name" | "module">,
) =>
  noteSettings(ctx, {
    ...{ area: "workflow_rules", action, module },
    ...{ targetId: id, targetName: name },
  });

const summary = ({ id, revision, module, name, active, position }: StoredWorkflowRule) => ({
  ...{ id, revision, module, name, active, position },
});
const full = (rule: StoredWorkflowRule) => ({
  ...summary(rule),
  ...(rule.description ? { description: rule.description } : {}),
  trigger: rule.trigger,
  branches: shownBranches(rule.branches),
});

const EMAIL_NOTES: Record<Awaited<ReturnType<typeof workflowMailLimits>>[number], string> = {
  sandbox:
    "This is a sandbox: e-mails of rules are written to the log of the rule and not sent. Tell the person.",
  mail_not_permitted:
    "A rule's e-mail is sent in the name of the person whose change starts the rule, and this person's profile may not send e-mail from this module: theirs are written to the log of the rule and not sent. An administrator changes the profile. Tell the person.",
  closed:
    "E-mail is switched off: e-mails of rules are written to the log of the rule and not sent. An administrator switches it on under Settings > Channels > Email > Organization Emails. Tell the person.",
  test: "Only the allowed test address can be written to: a rule's e-mail to anybody else is written to the log of the rule and not sent. Tell the person.",
  no_mail_account:
    "A rule's e-mail leaves from the mailbox of the person whose change starts the rule, and this person has no mailbox connected: theirs are written to the log of the rule and not sent. Tell the person.",
  default_sender_unavailable:
    "The organization's default sender is not available: e-mails of rules are written to the log of the rule and not sent. An administrator has to check it. Tell the person.",
};
/** What the person has to know about the e-mails of the module's rules as sending is set now. */
export const emailNotes = async ({ ctx }: ToolContext, module: string) =>
  (await workflowMailLimits(ctx, module)).map((limit) => EMAIL_NOTES[limit]);
export const WEBHOOK_NOTE =
  "Sending of webhooks is switched off: calls are written to the log and not sent. An administrator switches it on under Workflow Rules.";

/** What the person has to know about the rule as it is now. */
async function notes(tools: ToolContext, rule: StoredWorkflowRule, choices: EditorChoices) {
  const kinds = new Set(
    everyAction(rule.branches).map((action) =>
      action.kind === "saved"
        ? choices.savedActions?.find(({ id }) => id === action.actionId)?.kind
        : action.kind,
    ),
  );
  return [
    rule.active
      ? "The rule is active: it works from now on."
      : "The rule is not active and does nothing until updateWorkflowRuleById sets active to true.",
    ...(kinds.has("email") ? await emailNotes(tools, rule.module) : []),
    ...(kinds.has("webhook") && !(await getAutomationRules().webhooksEnabled(tools.ctx))
      ? [WEBHOOK_NOTE]
      : []),
  ];
}

export const getWorkflowConfigurations = defineTool({
  name: "getWorkflowConfigurations",
  title: "What rules can use",
  description:
    "What a workflow rule of one module can be made of: the exact form of triggers, conditions and actions (shapes, a JSON Schema), fields to set, date fields, ids of users, roles, groups, assignment rules, templates and saved actions, and whether webhooks are sent. Read it before you write a rule.",
  access: "read",
  input: z.strictObject({ module: moduleName }),
  module: ({ module }) => module,
  async run(tools, input) {
    const choices = await ruleModule(tools, input.module);
    const { module, fields, users, roles, groups, assignmentRules, emailTemplates } = choices;
    const people = fittingRows(users, 40_000);
    const options = (name: string) =>
      choices.taskFields
        .find(({ apiName }) => apiName === name)
        ?.picklist?.map(({ storedValue }) => storedValue) ?? [];
    return {
      module,
      shapes: ruleShapes(),
      fields_to_set: fields.filter(isRuleWritable).map(({ apiName }) => apiName),
      date_fields: fields.flatMap(({ apiName, dataType }) =>
        dataType === "date" || dataType === "datetime" ? [apiName] : [],
      ),
      users: people.rows,
      ...(people.cut ? { users_in_all: users.length } : {}),
      roles,
      groups,
      assignment_rules: assignmentRules,
      email_templates: emailTemplates,
      saved_actions: choices.savedActions ?? [],
      task_priorities: options("Priority"),
      task_statuses: options("Status"),
      webhooks_are_sent: await getAutomationRules().webhooksEnabled(tools.ctx),
    };
  },
});

export const getWorkflowRules = defineTool({
  name: "getWorkflowRules",
  title: "List workflow rules",
  description:
    "The workflow rules in the order they run: id, name, whether active and what starts them.",
  access: "read",
  input: z.strictObject({ module: moduleName.optional() }),
  module: ({ module }) => module,
  async run(tools, input) {
    await requireRight(tools, "manageAutomation");
    const module = input.module && (await readModule(tools, input.module)).apiName;
    const rules = (await getAutomationRules().listWorkflows(tools.ctx))
      .filter((rule) => !module || rule.module === module)
      .map((rule) => ({
        ...summary(rule),
        trigger: rule.trigger.kind === "record" ? rule.trigger.on : rule.trigger.kind,
      }));
    const { rows, cut } = fittingRows(rules);
    return { rules: rows, ...(cut ? { in_all: rules.length, note: "Ask for one module." } : {}) };
  },
});

export const getWorkflowRuleById = defineTool({
  name: "getWorkflowRuleById",
  title: "Get a workflow rule",
  description:
    "One workflow rule with trigger, conditions and actions, in the form postWorkflowRule and updateWorkflowRuleById take. Webhooks, functions and circuits written inside the rule are shown as kept, without address or values.",
  access: "read",
  input: z.strictObject({ id: ruleId }),
  async run(tools, { id }) {
    await requireRight(tools, "manageAutomation");
    return full(await getAutomationRules().getWorkflow(tools.ctx, id));
  },
});

export const postWorkflowRule = defineTool({
  name: "postWorkflowRule",
  title: "Add a workflow rule",
  description: `Makes a workflow rule: when the trigger happens to a record of the module, the first branch whose conditions it meets does its actions. The rule is active at once unless you say active: false, and it acts with system rights on every record of the module, so tell the person what it will do first. Pick lists go by stored value. Example: {"module":"Leads","name":"Hot leads","trigger":{"kind":"record","on":"create"},"branches":[{"when":{"conditions":[{"field":"Annual_Revenue","operator":"greater_than","value":100000}]},"actions":[{"kind":"field_update","field":"Rating","value":"Active"},{"kind":"create_task","subject":"Call \${Last_Name}","due_in_days":1}]}]}`,
  access: "execute",
  effect: { destructive: false, idempotent: false },
  input: z.strictObject({
    module: moduleName,
    name: ruleName,
    description: z.string().trim().max(4000).default(""),
    active: z.boolean().default(true),
    trigger: triggerBrief,
    branches: branchesBrief,
  }),
  module: ({ module }) => module,
  async run(tools, { trigger, branches, ...head }) {
    const choices = await ruleModule(tools, head.module);
    const input: WorkflowRuleInput = {
      ...head,
      module: choices.module,
      trigger: toTrigger(trigger),
      branches: toBranches(branches),
    };
    ruleCheck(choices).rule(input);
    checkPeople(everyAction(input.branches), choices);
    const saved = await explained(() => getAutomationRules().saveWorkflow(tools.ctx, input));
    await note(tools, "created", saved);
    return { added: true, ...summary(saved), notes: await notes(tools, saved, choices) };
  },
});

const changedSince = () =>
  new ConflictError(
    "Somebody changed this in the meantime. Read it again and make your change to what it is now.",
  );

export const updateWorkflowRuleById = defineTool({
  name: "updateWorkflowRuleById",
  title: "Change a workflow rule",
  description:
    'Changes a workflow rule; what you leave out stays. trigger and branches are replaced as a whole: read them with getWorkflowRuleById, change what is asked and send all of it, kept actions included. Also switches a rule on and off: {"id":"…","revision":3,"active":false}',
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: z.strictObject({
    id: ruleId,
    revision: revisionInput,
    name: ruleName.optional(),
    description: z.string().trim().max(4000).optional(),
    active: z.boolean().optional(),
    trigger: brief(triggerInput, z.looseObject({}), AGAIN).optional(),
    branches: brief(branchesInput, z.array(z.looseObject({})), AGAIN).optional(),
  }),
  async run(tools, { id, revision, active, trigger, branches, ...head }) {
    await requireRight(tools, "manageAutomation");
    const rules = getAutomationRules();
    const current = await rules.getWorkflow(tools.ctx, id);
    if (current.revision !== revision) throw changedSince();
    const choices = await ruleModule(tools, current.module);
    const rest = [head.name, head.description, trigger, branches].some((one) => one !== undefined);
    if (!rest && active === undefined)
      throw new ValidationError({
        id: ["Say what to change: name, description, active, trigger or branches."],
      });
    let saved: StoredWorkflowRule;
    if (rest) {
      const { module, name, description } = current;
      const input: WorkflowRuleInput = {
        module,
        name: head.name ?? name,
        description: head.description ?? description,
        active: active ?? current.active,
        trigger: trigger ? toTrigger(trigger) : current.trigger,
        branches: branches ? toBranches(branches, current.branches) : current.branches,
      };
      ruleCheck(choices).rule(input, current);
      if (branches) checkPeople(everyAction(input.branches), choices);
      saved = await explained(() => rules.saveWorkflow(tools.ctx, input, { id, revision }));
      await note(tools, "updated", saved);
    } else {
      // Like the switch in the list, which asks nothing about the rest of the rule.
      if (active !== current.active) {
        await rules.setActive(tools.ctx, "workflow", id, active === true);
        await note(tools, active ? "activated" : "deactivated", current);
      }
      saved = await rules.getWorkflow(tools.ctx, id);
    }
    return {
      changed: saved.revision !== revision,
      ...full(saved),
      notes: await notes(tools, saved, choices),
    };
  },
});

export const reorderWorkflowRules = defineTool({
  name: "reorderWorkflowRules",
  title: "Order workflow rules",
  description:
    "Sets the order in which the workflow rules of a module run. Name every rule of the module, active or not, as getWorkflowRules lists them.",
  access: "execute",
  effect: { destructive: false, idempotent: true },
  input: z.strictObject({
    module: moduleName,
    ids: z.array(ruleId).min(1).max(1000).describe("The first one first."),
  }),
  module: ({ module }) => module,
  async run(tools, input) {
    await requireRight(tools, "manageAutomation");
    const { apiName } = await readModule(tools, input.module);
    const rules = getAutomationRules();
    const own = async () =>
      (await rules.listWorkflows(tools.ctx)).filter(({ module }) => module === apiName);
    const known = new Set((await own()).map(({ id }) => id));
    const named = new Set(input.ids);
    if (
      named.size !== input.ids.length ||
      known.size !== named.size ||
      input.ids.some((id) => !known.has(id))
    )
      throw new ValidationError({
        ids: [
          `Name each of the ${known.size} rules of ${apiName} once; getWorkflowRules lists them.`,
        ],
      });
    await rules.reorder(tools.ctx, apiName, input.ids);
    await noteSettings(tools.ctx, {
      ...{ area: "workflow_rules", action: "reordered", module: apiName },
    });
    return { module: apiName, order: (await own()).map(({ id, name }) => ({ id, name })) };
  },
});

export const deleteWorkflowRuleById = defineTool({
  name: "deleteWorkflowRuleById",
  title: "Delete a workflow rule",
  description:
    "Deletes a workflow rule for good, together with what it still had to do later. Only when the person asked for it; to stop a rule, set active to false.",
  access: "execute",
  effect: { destructive: true, idempotent: true },
  input: z.strictObject({ id: ruleId }),
  async run(tools, { id }) {
    await requireRight(tools, "manageAutomation");
    const rules = getAutomationRules();
    const rule = await rules.getWorkflow(tools.ctx, id);
    await rules.remove(tools.ctx, "workflow", id);
    await note(tools, "deleted", rule);
    return { deleted: true, id, name: rule.name, module: rule.module };
  },
});

export const getWorkflowRuleUsage = defineTool({
  name: "getWorkflowRuleUsage",
  title: "Usage of workflow rules",
  description: `How often workflow rules ran, failed or could not send, and when last. With an id also the last ${RUNS} runs, with the reason for what was not done.`,
  access: "read",
  input: z.strictObject({ id: ruleId.optional() }),
  async run(tools, { id }) {
    await requireRight(tools, "manageAutomation");
    const service = getAutomationRules();
    const [rules, usage] = await Promise.all([
      service.listWorkflows(tools.ctx),
      service.usage(tools.ctx),
    ]);
    const numbers = (rule: StoredWorkflowRule) => {
      const { total = 0, failed = 0, notSent = 0, lastRunAt = null } = usage[rule.id] ?? {};
      return {
        ...{ id: rule.id, name: rule.name, module: rule.module, active: rule.active },
        ...{ runs: total, failed, not_sent: notSent, last_run: lastRunAt },
      };
    };
    if (!id) {
      const { rows, cut } = fittingRows(rules.map(numbers));
      return { rules: rows, ...(cut ? { in_all: rules.length } : {}) };
    }
    const rule = await service.getWorkflow(tools.ctx, id);
    const runs = await service.runs(tools.ctx, id, RUNS);
    return {
      ...numbers(rule),
      // Without names of records and details of a step: the first may be hidden from this person,
      // the second can hold the address of a webhook.
      last_runs: runs.map((run) => ({
        at: run.createdAt,
        started_by: run.trigger,
        record: { module: run.module, id: run.recordId },
        status: run.status,
        ...(run.reason ? { reason: run.reason } : {}),
        ...(run.dueAt ? { due: run.dueAt } : {}),
        actions: run.actions.map(({ action, state, reason }) => ({
          ...{ kind: action.kind, state },
          ...(reason ? { reason } : {}),
        })),
      })),
    };
  },
});
