import { listMembers } from "@crm/core";
import { listRoleNames, throughChannel } from "@crm/core/access";
import { callConnection } from "@crm/core/connections";
import type { AppError } from "@crm/core/errors";
import {
  type ButtonResult,
  type ButtonRun,
  type FunctionChain,
  FunctionSchedules,
  Functions,
  type FunctionTools,
} from "@crm/core/functions";
import type { OrgContext } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { setVariableValues, variableForCode } from "@crm/core/variables";
import { resolveLanguage } from "@/i18n/resolve-language";
import { noteSettings } from "@/server/audit-log/record";
import { jobQueue } from "@/server/automation/queue";
import { inWords } from "@/server/developer/problems";
import { queryFromCode } from "@/server/developer/queries";
import { readSavedLanguage } from "@/server/personal-settings/language";
import { raiseSignal } from "@/server/signals/raise";
import { channelAccess } from "./access/channel";
import { errorLocalizer } from "./api/error-language";
import { getAutomation } from "./automation";
import { getCircuits } from "./circuits";
import { getCustomizationCoordinator } from "./customization";
import { recordWriteObserver } from "./records";

/** The records of one person, as in every other part of the application, for code they run. */
export const personRecords = (ctx: OrgContext, { rootId, path }: FunctionChain) =>
  createFixtureRecordService(ctx, {
    source: "function",
    schema: getCustomizationCoordinator(),
    access: () => channelAccess(ctx, "functions"),
    listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
    listRoleIds: async () => (await listRoleNames(ctx)).map((role) => role.id),
    writeObserver: recordWriteObserver(
      ctx,
      // Every write of a run that nothing else started begins a chain of its own.
      { kind: "rule", rootId: rootId ?? crypto.randomUUID(), path },
      { background: true },
    ),
  });

/** What code reaches besides records (ADR 0035). */
const tools: FunctionTools = {
  getVariable: variableForCode,
  async setVariable(ctx, name, value) {
    const saved = await inWords(setVariableValues(ctx, [{ key: name, value }]));
    for (const { id, name: targetName } of saved)
      await noteSettings(ctx, { area: "variables", action: "updated", targetId: id, targetName });
    return variableForCode(ctx, name);
  },
  query: (...args) => throughChannel("functions", () => queryFromCode(...args)),
  invokeUrl: (ctx, request) => callConnection(ctx, request),
  raiseSignal: (ctx, signal) => raiseSignal(ctx, signal),
};

/** The sentence and field messages the person who runs the code would see in a form. */
export async function describeError(ctx: OrgContext, error: AppError) {
  const localizer = errorLocalizer(resolveLanguage(await readSavedLanguage(ctx.userId)));
  return {
    message: localizer.message(error),
    ...("fieldErrors" in error
      ? { fields: localizer.fields(error as Parameters<typeof localizer.fields>[0]) }
      : {}),
  };
}

/** Requests and the worker load separate module copies; they count the same running functions. */
const shared = globalThis as {
  __crmFunctions?: { functions: Functions; schedules: FunctionSchedules };
};

function own() {
  if (!shared.__crmFunctions) {
    const functions = new Functions({
      records: personRecords,
      jobQueue,
      tools,
      describeError,
      onFinished: async (orgId, { ok, automation, circuitStepId }) => {
        if (circuitStepId) await getCircuits().engine.functionEnded(orgId, circuitStepId);
        if (!ok && automation) await getAutomation().functionFailed(orgId, automation.runId);
      },
    });
    shared.__crmFunctions = {
      functions,
      schedules: new FunctionSchedules({ functions, jobQueue }),
    };
  }
  return shared.__crmFunctions;
}

export const getFunctions = (): Functions => own().functions;
export const getFunctionSchedules = (): FunctionSchedules => own().schedules;

/**
 * Entry points for custom buttons. `choices` lists what a button can be connected to, for
 * administrators; `run` is what a press does, with the rights of whoever presses it. The caller
 * decides who sees the button. A run answers within `FUNCTION_LIMITS.totalMs`.
 */
export const buttonFunctions = {
  choices: (ctx: OrgContext) => getFunctions().choices(ctx, "button"),
  run: (ctx: OrgContext, press: ButtonRun): Promise<ButtonResult> =>
    getFunctions().runForButton(ctx, press),
};
