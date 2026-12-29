import { listMembers, memberContext, type OrgContext } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { actionProblem } from "@crm/core/automation";
import {
  errorText,
  ForbiddenError,
  isAppError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "@crm/core/errors";
import type { FormatOptions } from "@crm/core/format";
import {
  createMacroStore,
  hasMacros,
  isMacroField,
  type Macro,
  type MacroAction,
  type MacroInput,
  type MacroReader,
  type MacroReason,
  type MacroRun,
  type MacroShare,
  macroInputSchema,
} from "@crm/core/macros";
import type { EmailTemplateContent } from "@crm/core/mail";
import { isClosed } from "@crm/core/masking/model";
import { hasMassMail } from "@crm/core/mass-mail";
import type { FieldDefinition } from "@crm/core/records";
import { z } from "zod";
import { permissionAllows } from "@/lib/access/route-permission";
import { loadCurrencyFormats, loadOrganizationFormat } from "@/lib/format-settings";
import { getRecordService } from "@/lib/records";
import { jobQueue } from "@/server/automation/queue";
import { automationRecords } from "@/server/automation/records";
import { maySendMail } from "@/server/mail/permission";
import { mailSendingNow } from "@/server/mail/sending";
import { getTemplateStore, recordTexts } from "@/server/mail/templates";
import { senderOf } from "@/server/mass-mail/service";
import { recordName } from "@/server/record-name";

export const macros = createMacroStore({ jobQueue });
const PAGE = 100;

/** The tools that make a macro, by the kind of action each one is for. */
type Tools = Record<MacroAction["kind"], boolean>;
async function toolsOf(ctx: OrgContext, module: string): Promise<Tools> {
  const access = await getAccessSnapshot(ctx);
  return {
    email: hasMassMail(module) && permissionAllows(access, { moduleList: "massEmail", module }),
    field_update: permissionAllows(access, { moduleList: "massUpdate", module }),
    create_task: permissionAllows(access, { module: "Tasks", action: "create" }),
  };
}
const maySee = async (ctx: OrgContext, module: string): Promise<boolean> =>
  hasMacros(module) && permissionAllows(await getAccessSnapshot(ctx), { module, action: "view" });
/** Making macros needs every tool, also for a macro that uses only one of them. */
async function mayCreate(ctx: OrgContext, module: string): Promise<boolean> {
  const tools = await toolsOf(ctx, module);
  return tools.field_update && tools.create_task && (tools.email || !hasMassMail(module));
}
async function assertMayCreate(ctx: OrgContext, module: string): Promise<void> {
  if (!(await mayCreate(ctx, module))) throw new ForbiddenError(undefined, "permission_denied");
}
/** Also false for a module the organization has closed. */
export async function isOpen(ctx: OrgContext, module: string): Promise<boolean> {
  if (!(await maySee(ctx, module))) return false;
  try {
    await getRecordService(ctx).getModule(module);
    return true;
  } catch (error) {
    if (isAppError(error) && ["not_found", "permission_denied"].includes(error.code)) return false;
    throw error;
  }
}
async function assertOpen(ctx: OrgContext, module: string): Promise<void> {
  if (!(await isOpen(ctx, module))) throw new NotFoundError();
}
const readerOf = async (ctx: OrgContext): Promise<MacroReader> => {
  const { profileKind, groupIds } = await getAccessSnapshot(ctx);
  return { admin: profileKind === "administrator", groupIds: [...(groupIds ?? [])] };
};

/** The template as `ctx` finds it: active and of the module. */
async function templateFor(
  ctx: OrgContext,
  module: string,
  id: string,
): Promise<EmailTemplateContent | null> {
  try {
    const template = await getTemplateStore(ctx).get(id);
    return template.module === module && template.status === "active" ? template : null;
  } catch (error) {
    if (isAppError(error) && error.code === "not_found") return null;
    throw error;
  }
}

/** What a run needs besides the records, and what stands in the way of each action. */
export interface MacroPlan {
  /** By the place of the action. Null: nothing is in its way before a record is looked at. */
  problems: (MacroReason | null)[];
  fields: ReadonlyMap<string, FieldDefinition>;
  email: {
    template: EmailTemplateContent;
    /** Who finds the template; the message itself is always written by the runner. */
    owner: OrgContext;
    sender: Awaited<ReturnType<typeof senderOf>>;
  } | null;
}

/**
 * Decides what the runner may do through the macro (ADR 0055). Its creator lends two things while
 * they are a member and have them: the tools for many records, which the runner's profile may
 * lack, and the text of the template. What the runner may see and change, down to each field,
 * stays the runner's own.
 */
export async function planMacro(
  ctx: OrgContext,
  { module, actions, lentBy }: Pick<MacroRun, "module" | "actions" | "lentBy">,
): Promise<MacroPlan> {
  const lender = lentBy === ctx.userId ? ctx : await memberContext(ctx.orgId, lentBy);
  const [own, mayEdit, lent, members, metadata] = await Promise.all([
    toolsOf(ctx, module),
    // The record service leaves the profile to its callers; a route would have asked it.
    getAccessSnapshot(ctx).then((access) => permissionAllows(access, { module, action: "edit" })),
    lender ? toolsOf(lender, module) : null,
    listMembers(ctx),
    getRecordService(ctx).getModule(module),
  ]);
  const people = new Set(members.map(({ userId }) => userId));
  const fields = new Map(metadata.fields.map((field) => [field.apiName, field]));
  let email: MacroPlan["email"] = null;
  const problemOf = async (action: MacroAction): Promise<MacroReason | null> => {
    if (!own[action.kind] && !lent?.[action.kind]) return "not_allowed";
    switch (action.kind) {
      case "field_update": {
        if (!mayEdit) return "no_edit";
        const field = fields.get(action.field);
        if (field) return isMacroField(field) ? null : "no_field";
        const all = await automationRecords(ctx, {
          name: "Macro",
          step: "macro:fields",
        }).getModule(module);
        return all.fields.some(({ apiName }) => apiName === action.field)
          ? "no_field"
          : "field_gone";
      }
      case "create_task":
        return action.ownerId === null || people.has(action.ownerId) ? null : "owner_gone";
      case "email": {
        if (!(await maySendMail(ctx, module))) return "no_send";
        const mine = await templateFor(ctx, module, action.templateId);
        const template =
          mine ?? (lender ? await templateFor(lender, module, action.templateId) : null);
        if (!template) return "template_gone";
        const isClosedNow = (await mailSendingNow(ctx.orgId)).state === "closed";
        const sender = await senderOf(ctx).catch((error: unknown) => {
          if (isAppError(error) && error.code === "default_sender_unavailable") return error.code;
          throw error;
        });
        if (sender === "default_sender_unavailable")
          return isClosedNow ? "mail_sending_closed" : sender;
        email = { template, owner: mine || !lender ? ctx : lender, sender };
        if (ctx.sandboxOf) return "sandbox";
        if (isClosedNow) return "mail_sending_closed";
        return sender ? null : "no_mailbox";
      }
    }
  };
  const problems: (MacroReason | null)[] = [];
  for (const action of actions) problems.push(await problemOf(action));
  return { problems, fields, email };
}

/** Refuses what the creator could not do on their own. */
async function checked(ctx: OrgContext, module: string, input: unknown): Promise<MacroInput> {
  const macro = parseInput(macroInputSchema, input);
  const service = getRecordService(ctx);
  const [members, { fields }, tasks] = await Promise.all([
    listMembers(ctx),
    service.getModule(module),
    service.getModule("Tasks"),
  ]);
  const known = new Map(fields.map((field) => [field.apiName, field]));
  const fits = (name: string, value: string | null) =>
    value === null ||
    tasks.fields
      .find(({ apiName }) => apiName === name)
      ?.picklist?.some(({ storedValue }) => storedValue === value) === true;
  const problems: Record<string, ReturnType<typeof errorText>[]> = {};
  for (const [index, action] of macro.actions.entries()) {
    const at = `actions.${index}`;
    if (action.kind === "email") {
      if (!hasMassMail(module) || !(await templateFor(ctx, module, action.templateId)))
        problems[at] = [errorText("macroTemplate", "Choose an e-mail template of this module.")];
    } else if (action.kind === "field_update") {
      const field = known.get(action.field);
      if (!field || !isMacroField(field))
        problems[at] = [errorText("macroField", "Choose a field you may change.")];
      else if (actionProblem(action, known))
        problems[at] = [
          errorText("macroValue", `Enter a value that ${field.label} can hold.`, {
            field: field.label,
          }),
        ];
    } else if (
      (action.ownerId !== null && !members.some(({ userId }) => userId === action.ownerId)) ||
      !fits("Priority", action.priority) ||
      !fits("Status", action.status)
    )
      problems[at] = [errorText("macroTask", "Check the owner, the status and the priority.")];
  }
  if (Object.keys(problems).length) throw new ValidationError(problems);
  return macro;
}

const shown = (
  macro: Macro,
  ctx: OrgContext,
  admin: boolean,
  names: ReadonlyMap<string, string>,
) => {
  const { actions: _, createdBy, visibility, ...rest } = macro;
  const isMine = createdBy === ctx.userId;
  return {
    ...rest,
    createdBy: names.get(createdBy) ?? "",
    creatorLeft: !names.has(createdBy),
    isMine,
    isShared: visibility !== "private",
    canDelete: isMine || (admin && !names.has(createdBy)),
  };
};
export type ShownMacro = ReturnType<typeof shown>;
const memberNames = async (ctx: OrgContext) =>
  new Map((await listMembers(ctx)).map(({ userId, name }) => [userId, name]));

export async function listMacros(ctx: OrgContext, module: string) {
  await assertOpen(ctx, module);
  const reader = await readerOf(ctx);
  const names = await memberNames(ctx);
  return {
    data: (await macros.list(ctx, reader, module)).map((macro) =>
      shown(macro, ctx, reader.admin, names),
    ),
    canCreate: await mayCreate(ctx, module),
    /** The results of a run outlive its macro. */
    hasRuns: (await macros.runs(ctx, module)).length > 0,
  };
}

export async function createMacro(ctx: OrgContext, module: string, input: unknown) {
  await assertOpen(ctx, module);
  await assertMayCreate(ctx, module);
  return { id: await macros.create(ctx, module, await checked(ctx, module, input)) };
}

/** A macro the person sees, of a module they may open. */
async function open(ctx: OrgContext, id: string) {
  const reader = await readerOf(ctx);
  const macro = await macros.get(ctx, reader, id);
  await assertOpen(ctx, macro.module);
  return { macro, reader };
}

/** One action as the reader may know it: a field they do not see has no name and no value. */
export type ShownAction = { problem: MacroReason | null } & (
  | { kind: "email"; templateName: string | null }
  | {
      kind: "field_update";
      field: FieldDefinition | null;
      /** Null: the field is emptied, unless the value is one the reader may not see. */
      value: string | null;
      isValueHidden: boolean;
    }
  | {
      kind: "create_task";
      subject: string;
      dueInDays: number | null;
      dueUnit: "days" | "months";
      remind: Extract<MacroAction, { kind: "create_task" }>["remind"] | null;
      /** Null: the owner of the record. Empty: somebody who left. */
      owner: string | null;
      priority: FieldDefinition | null;
      status: FieldDefinition | null;
      priorityValue: string | null;
      statusValue: string | null;
      description: string;
    }
);
async function shownActions(
  ctx: OrgContext,
  macro: Pick<MacroRun, "module" | "actions" | "lentBy">,
): Promise<ShownAction[]> {
  const { problems, fields, email } = await planMacro(ctx, macro);
  const names = await memberNames(ctx);
  const format: FormatOptions = {
    ...(await loadOrganizationFormat(ctx.timeZone)),
    ...(await loadCurrencyFormats(ctx)),
  };
  const tasks = new Map(
    (
      await getRecordService(ctx)
        .getModule("Tasks")
        .catch(refusedAs({ fields: [] }))
    ).fields.map((field) => [field.apiName, field]),
  );
  return Promise.all(
    macro.actions.map(async (action, index): Promise<ShownAction> => {
      const problem = problems[index] ?? null;
      if (action.kind === "email")
        return { kind: "email", problem, templateName: email?.template.name ?? null };
      if (action.kind === "field_update") {
        // The value a macro writes would tell what is behind a mask the reader cannot lift.
        const known = fields.get(action.field);
        const field = known && !isClosed(known) ? known : null;
        const texts = field
          ? await recordTexts(
              ctx,
              macro.module,
              { id: "", fields: { [action.field]: action.value } },
              new Set([`${macro.module}.${action.field}`]),
              format,
            )
          : null;
        const value = texts?.get(action.field) || null;
        const given = Array.isArray(action.value) ? action.value.length > 0 : action.value;
        const isValueHidden = field !== null && !value && Boolean(given);
        return { kind: "field_update", problem, field, value, isValueHidden };
      }
      const { subject, dueInDays, dueUnit = "days", remind = null, ownerId, description } = action;
      return {
        kind: "create_task",
        problem,
        subject,
        dueInDays,
        dueUnit,
        remind,
        description,
        owner: ownerId === null ? null : (names.get(ownerId) ?? ""),
        priority: tasks.get("Priority") ?? null,
        status: tasks.get("Status") ?? null,
        priorityValue: action.priority,
        statusValue: action.status,
      };
    }),
  );
}
const refusedAs =
  <T>(value: T) =>
  (error: unknown): T => {
    if (isAppError(error)) return value;
    throw error;
  };

/** For the review before a run. What to edit and whom it is shared with is for its creator. */
export async function getMacro(ctx: OrgContext, id: string) {
  const { macro, reader } = await open(ctx, id);
  const isMine = macro.createdBy === ctx.userId;
  return {
    ...shown(macro, ctx, reader.admin, await memberNames(ctx)),
    steps: await shownActions(ctx, { ...macro, lentBy: macro.createdBy }),
    input: isMine
      ? {
          actions: macro.actions,
          visibility: macro.visibility,
          shares: await macros.shares(ctx, id),
        }
      : null,
  };
}
export type MacroDetail = Awaited<ReturnType<typeof getMacro>>;

export async function updateMacro(ctx: OrgContext, id: string, input: unknown): Promise<void> {
  const { macro, reader } = await open(ctx, id);
  if (macro.createdBy === ctx.userId) await assertMayCreate(ctx, macro.module);
  await macros.update(ctx, reader, id, await checked(ctx, macro.module, input));
}
export async function removeMacro(ctx: OrgContext, id: string): Promise<void> {
  const reader = await readerOf(ctx);
  const { createdBy } = await macros.get(ctx, reader, id);
  await macros.remove(ctx, reader, id, !(await memberNames(ctx)).has(createdBy));
}

/** What the form offers. */
export async function macroChoices(ctx: OrgContext, module: string) {
  await assertOpen(ctx, module);
  await assertMayCreate(ctx, module);
  const service = getRecordService(ctx);
  const store = getTemplateStore(ctx);
  const [{ fields }, tasks, templates, folders, targets] = await Promise.all([
    service.getModule(module),
    service.getModule("Tasks"),
    hasMassMail(module) ? store.list() : [],
    hasMassMail(module) ? store.listFolders() : [],
    macros.shareTargets(ctx),
  ]);
  return {
    hasEmail: hasMassMail(module),
    fields: fields.filter(isMacroField),
    taskFields: tasks.fields.filter(({ apiName }) => ["Priority", "Status"].includes(apiName)),
    emailTemplates: templates
      .filter((template) => template.module === module && template.status === "active")
      .map(({ id, name, folderId }) => ({ id, name, folderId })),
    emailFolders: folders.map(({ id, name }) => ({ id, name })),
    ...targets,
  };
}
export type MacroChoices = Awaited<ReturnType<typeof macroChoices>>;
export type MacroShares = (MacroShare & { name: string })[];

const startSchema = z.strictObject({
  // The store names the limit in its answer.
  ids: z.array(z.string().min(1).max(256)).min(1),
});
export async function startMacro(ctx: OrgContext, id: string, input: unknown) {
  const { reader } = await open(ctx, id);
  const { ids } = parseInput(startSchema, input);
  return { id: await macros.start(ctx, reader, id, ids) };
}

const shownRun = ({ actions, runBy: _, lentBy: __, macroId, ...run }: MacroRun) => ({
  ...run,
  hasMacro: macroId !== null,
  kinds: actions.map(({ kind }) => kind),
});
export type ShownRun = ReturnType<typeof shownRun>;

/** A run and its results are for the person who started it. */
async function ownRun(ctx: OrgContext, id: string): Promise<MacroRun> {
  const run = await macros.getRun(ctx.orgId, id);
  if (run.runBy !== ctx.userId) throw new NotFoundError();
  return run;
}
export async function listMacroRuns(ctx: OrgContext, module: string) {
  await assertOpen(ctx, module);
  return { data: (await macros.runs(ctx, module)).map(shownRun) };
}
export const getMacroRun = async (ctx: OrgContext, id: string) => shownRun(await ownRun(ctx, id));
export async function stopMacroRun(ctx: OrgContext, id: string) {
  await macros.stop(ctx.orgId, id, "person", ctx.userId);
  return getMacroRun(ctx, id);
}

/** A page of the results; a record the person may not see any more has no name and no id. */
export async function listMacroRunRecords(ctx: OrgContext, id: string, after: number) {
  const run = await ownRun(ctx, id);
  const rows = await macros.records(ctx.orgId, run, after, PAGE + 1);
  const page = rows.slice(0, PAGE);
  const names = new Map<string, string>();
  if (await isOpen(ctx, run.module)) {
    const ids = new Set(page.flatMap(({ recordId }) => (recordId ? [recordId] : [])));
    for (const record of await getRecordService(ctx).scan(run.module, { ids }))
      if (record) names.set(record.id, recordName(run.module, record));
  }
  return {
    data: page.map(({ recordId, ...row }) => {
      const name = recordId === null ? undefined : names.get(recordId);
      return { ...row, record: recordId && name !== undefined ? { id: recordId, name } : null };
    }),
    next: rows.length > PAGE ? (page.at(-1)?.position ?? null) : null,
  };
}
export type ShownRunRecord = Awaited<ReturnType<typeof listMacroRunRecords>>["data"][number];
