import { listMembers, organizationSystemContext } from "@crm/core";
import { activityWriteObserver } from "@crm/core/activity-automation";
import {
  ActionLibrary,
  AutomationEngine,
  AutomationRules,
  ConnectedWorkflows,
  pickOwner,
  type RuleRecordsFactory,
  rulesOnlyOrigin,
} from "@crm/core/automation";
import { blueprintActionUses } from "@crm/core/blueprints";
import { findCircuit } from "@crm/core/circuits";
import { isAppError } from "@crm/core/errors";
import type { OrgContext, RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { combineWriteObservers, type RecordWriteObserver } from "@crm/core/records/write-observer";
import { signalWriteObserver } from "@crm/core/signals";
import type { WebformAutomation } from "@crm/core/webforms";
import { jobQueue } from "@/server/automation/queue";
import { activityAutomation } from "@/server/automation/records";
import { taskNoticeSubject } from "@/server/automation/task-notice-messages";
import { incentives } from "@/server/incentives";
import { assertUnlockedForRules, getApprovals } from "./approvals";
import { getCadences } from "./cadences";
import { getCircuits } from "./circuits";
import { getCustomizationCoordinator } from "./customization";
import { getFunctions } from "./functions";
import { getJourneys } from "./journeys";
import { pathFinderTracking } from "./path-finder";
import { getSignals } from "./signals";

/** Records as rules see and change them: no access limits, but the approval lock holds. */
const ruleRecords: RuleRecordsFactory = (ctx, rule) => {
  const approvals = getApprovals();
  const lock: RecordWriteObserver["assertEditable"] = ({ module, ids, operation }) =>
    assertUnlockedForRules(ctx, module, ids, operation, rule?.approval?.requestId);
  const service = createFixtureRecordService(ctx, {
    system: true,
    sharedMetadata: true,
    source: "automation",
    ...(rule ? { actorName: rule.name } : {}),
    schema: getCustomizationCoordinator(),
    listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
    ...(rule
      ? {
          writeObserver: combineWriteObservers(
            rule.approval
              ? { assertEditable: lock, afterWrite: async () => {} }
              : { ...approvals.writeObserver(ctx, rule.decided), assertEditable: lock },
            getJourneys().writeObserver(ctx, rule.observer.origin),
            pathFinderTracking.observer(ctx),
            getCadences().writeObserver(ctx),
            activityWriteObserver(ctx, activityAutomation),
            signalWriteObserver(ctx, getSignals().raise),
            incentives().observer(ctx),
            rule.observer,
          ),
        }
      : {}),
  });
  return {
    getModule: (module) => service.getModule(module),
    get: (module, id) => service.get(module, id),
    create: (module, input, options) => service.create(module, input, options),
    update: (module, id, input, options) => service.update(module, id, input, options),
    listViews: (module) => service.listViews(module),
    list: (module, query) => service.list(module, query),
    tags: service.tags,
    assertUnlocked: (module, id) => lock({ module, ids: [id], operation: "update" }),
  };
};

/** Route handlers and the start-up hook load separate module copies; they share one engine. */
const shared = globalThis as {
  __crmAutomation?: {
    engine: AutomationEngine;
    rules: AutomationRules;
    actions: ActionLibrary;
    connected: ConnectedWorkflows;
  };
};

function automation() {
  if (!shared.__crmAutomation) {
    const engine = new AutomationEngine({
      records: ruleRecords,
      taskNoticeSubject,
      sendMail: async (ctx, input) => {
        const { sendWorkflowMail } = await import("@/server/mail/workflow");
        return sendWorkflowMail(ctx, input);
      },
      jobQueue,
      functions: {
        find: (orgId, id) => getFunctions().forRules(orgId, id),
        enqueue: (...run) => getFunctions().enqueue(...run),
      },
      circuits: {
        find: findCircuit,
        room: (...where) => getCircuits().engine.room(...where),
        start: (...run) => getCircuits().engine.start(...run),
      },
    });
    const fields = async (ctx: OrgContext, module: string) =>
      (await ruleRecords(ctx, null).getModule(module)).fields;
    shared.__crmAutomation = {
      engine,
      rules: new AutomationRules({ engine, fields }),
      actions: new ActionLibrary({ fields, otherUses: blueprintActionUses }),
      connected: new ConnectedWorkflows({ fields }),
    };
  }
  return shared.__crmAutomation;
}

export const getAutomation = (): AutomationEngine => automation().engine;
export const getActionLibrary = (): ActionLibrary => automation().actions;
export const getConnectedWorkflows = (): ConnectedWorkflows => automation().connected;
export const getAutomationRules = (): AutomationRules => automation().rules;

/** The owner an assignment rule gives a record that is about to be created. */
export async function assignOwner(
  ctx: OrgContext,
  module: string,
  ruleId: string,
  fields: RecordInput,
) {
  const records = createFixtureRecordService(ctx, {
    system: true,
    sharedMetadata: true,
    schema: getCustomizationCoordinator(),
  });
  // Conditions may ask for a default, a formula or a score, which the input does not have. A record
  // that cannot be made is refused by the create itself.
  const planned = await records.preview(module, fields).catch((error: unknown) => {
    if (isAppError(error)) return { fields };
    throw error;
  });
  return pickOwner(ctx.orgId, {
    module,
    ruleId,
    fields: planned.fields,
    definitions: (await records.getModule(module)).fields,
    userId: ctx.userId,
    now: new Date(),
  });
}

/** Automation of public web forms: owner assignment and rules, as the form's creator. */
export const webformAutomation: WebformAutomation = {
  assignOwner: async (orgId, module, ruleId, fields) =>
    assignOwner(await organizationSystemContext(orgId), module, ruleId, fields),
  observer: (ctx, userId, defer) =>
    combineWriteObservers(
      getAutomation().observer(ctx, { defer, origin: rulesOnlyOrigin({ userId }) }),
      pathFinderTracking.observer(ctx),
    ),
  trackSubmission: (ctx, event) =>
    pathFinderTracking.capture(ctx, { ...event, type: "webform_submission" }),
  async signal(orgId, { id, module, recordId }) {
    if (!(await getSignals().isOn(orgId, "webform_submitted"))) return false;
    await getSignals().raise(orgId, [
      { source: "webform_submitted", key: `webform:${id}`, record: { module, id: recordId } },
    ]);
    return true;
  },
};
