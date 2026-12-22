import { getDb, listMembers, systemOrgContext } from "@crm/core";
import { activityWriteObserver } from "@crm/core/activity-automation";
import {
  AutomationEngine,
  AutomationRules,
  pickOwner,
  type RuleRecordsFactory,
  rulesOnlyOrigin,
} from "@crm/core/automation";
import type { OrgContext, RecordInput } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { combineWriteObservers, type RecordWriteObserver } from "@crm/core/records/write-observer";
import type { WebformAutomation } from "@crm/core/webforms";
import { schema } from "@crm/db";

import { activityAutomation } from "@/server/automation/records";
import { getApprovals } from "./approvals";
import { getCadences } from "./cadences";
import { getCustomizationCoordinator } from "./customization";
import { getJourneys } from "./journeys";

const NOBODY = "00000000-0000-0000-0000-000000000000";

/** Records as rules see and change them: no access limits, but the approval lock holds. */
const ruleRecords: RuleRecordsFactory = (ctx, rule) => {
  const approvals = getApprovals();
  const lock: RecordWriteObserver["assertEditable"] = ({ module, ids, operation }) =>
    // The rule acts for nobody: an administrator's or approver's right to edit is not its own.
    approvals.assertEditable({ ...ctx, userId: NOBODY, role: "member" }, module, ids, operation);
  const service = createFixtureRecordService(ctx, {
    system: true,
    source: "automation",
    ...(rule ? { actorName: rule.name } : {}),
    schema: getCustomizationCoordinator(),
    listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
    ...(rule
      ? {
          writeObserver: combineWriteObservers(
            { ...approvals.writeObserver(ctx, rule.decided), assertEditable: lock },
            getJourneys().writeObserver(ctx),
            getCadences().writeObserver(ctx),
            activityWriteObserver(ctx, activityAutomation),
            rule.observer,
          ),
        }
      : {}),
  });
  return {
    getModule: (module) => service.getModule(module),
    get: (module, id) => service.get(module, id),
    create: (module, input, options) => service.create(module, input, options),
    update: (module, id, input) => service.update(module, id, input),
    listViews: (module) => service.listViews(module),
    list: (module, query) => service.list(module, query),
    tags: service.tags,
    assertUnlocked: (module, id) => lock({ module, ids: [id], operation: "update" }),
  };
};

/** Route handlers and the start-up hook load separate module copies; they share one engine. */
const shared = globalThis as {
  __crmAutomation?: { engine: AutomationEngine; rules: AutomationRules };
  __crmAutomationClock?: ReturnType<typeof setInterval>;
};

function automation() {
  if (!shared.__crmAutomation) {
    const engine = new AutomationEngine({ records: ruleRecords });
    shared.__crmAutomation = {
      engine,
      rules: new AutomationRules({
        engine,
        fields: async (ctx, module) => (await ruleRecords(ctx, null).getModule(module)).fields,
      }),
    };
  }
  return shared.__crmAutomation;
}

export const getAutomation = (): AutomationEngine => automation().engine;
export const getAutomationRules = (): AutomationRules => automation().rules;

/** The owner an assignment rule gives a record that is about to be created. */
export async function assignOwner(
  ctx: OrgContext,
  module: string,
  ruleId: string,
  fields: RecordInput,
) {
  return pickOwner(ctx.orgId, {
    module,
    ruleId,
    fields,
    definitions: (await ruleRecords(ctx, null).getModule(module)).fields,
    userId: ctx.userId,
    now: new Date(),
  });
}

/** Automation of public web forms: owner assignment and rules, as the form's creator. */
export const webformAutomation: WebformAutomation = {
  assignOwner: (orgId, module, ruleId, fields) =>
    assignOwner(systemOrgContext(orgId), module, ruleId, fields),
  observer: (ctx, userId, defer) =>
    getAutomation().observer(ctx, { defer, origin: rulesOnlyOrigin({ userId }) }),
};

const TICK_MS = 10_000;

/** Runs time-based rules and what a stopped server left unfinished, for every organization. */
export function startAutomationClock(): void {
  if (shared.__crmAutomationClock) return;
  let busy = false;
  const round = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const { id } of await getDb()
        .select({ id: schema.organizations.id })
        .from(schema.organizations))
        await getAutomation()
          .tick(id)
          .catch((error) => console.error("Automation clock failed", error));
    } catch (error) {
      console.error("Automation clock failed", error);
    } finally {
      busy = false;
    }
  };
  shared.__crmAutomationClock = setInterval(() => void round(), TICK_MS);
  shared.__crmAutomationClock.unref();
}
