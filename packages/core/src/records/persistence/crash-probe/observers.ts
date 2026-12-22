import type { AccessSnapshot } from "../../../access/types";
import { ApprovalService, accessApproverDirectory } from "../../../approvals";
import {
  AutomationEngine,
  AutomationRules,
  decidedIn,
  type RuleRecordsFactory,
  rulesOnlyOrigin,
} from "../../../automation";
import { createJourneysService } from "../../../journeys";
import type { OrgContext } from "../../../tenancy/types";
import { createFixtureRecordService } from "../../fixture";
import {
  combineWriteObservers,
  type RecordWriteObserver,
  type WriteOrigin,
} from "../../write-observer";

export const approvals = new ApprovalService({
  directory: accessApproverDirectory,
  systemRecords: (ctx, decision) =>
    createFixtureRecordService(ctx, {
      system: true,
      ...(decision
        ? {
            writeObserver: engine.observer(ctx, {
              defer: decision.defer,
              origin: rulesOnlyOrigin({ processId: decision.processId }),
            }),
          }
        : {}),
    }),
});
export const journeys = createJourneysService({
  accessSnapshotProvider: async () =>
    ({
      profileKind: "administrator",
      permissions: { modules: {}, admin: {} },
    }) as unknown as AccessSnapshot,
});

const NOBODY = "00000000-0000-0000-0000-000000000000";
const ruleRecords: RuleRecordsFactory = (ctx, rule) => {
  const lock: RecordWriteObserver["assertEditable"] = ({ module, ids, operation }) =>
    approvals.assertEditable({ ...ctx, userId: NOBODY, role: "member" }, module, ids, operation);
  const service = createFixtureRecordService(ctx, {
    system: true,
    source: "automation",
    ...(rule
      ? {
          actorName: rule.name,
          writeObserver: combineWriteObservers(
            { ...approvals.writeObserver(ctx, rule.decided), assertEditable: lock },
            journeys.writeObserver(ctx, rule.observer.origin),
            rule.observer,
          ),
        }
      : {}),
  });
  return Object.assign(service, {
    assertUnlocked: (module: string, id: string) =>
      lock({ module, ids: [id], operation: "update" }),
  });
};
/** Moves the clock of the rules, so a test need not wait for a lease to end. */
export const clock = { now: () => new Date() };
export const engine = new AutomationEngine({ records: ruleRecords, now: () => clock.now() });
export const rules = new AutomationRules({
  engine,
  fields: async (ctx, module) => (await ruleRecords(ctx, null).getModule(module)).fields,
});

/** The real observers of the application, as both test processes install them. */
export function realObserver(ctx: OrgContext, origin?: WriteOrigin): RecordWriteObserver {
  const automation = engine.observer(ctx, origin ? { origin } : {});
  if (origin?.kind === "rules") return automation;
  return combineWriteObservers(
    approvals.writeObserver(ctx, Array.isArray(origin?.path) ? decidedIn(origin.path) : []),
    journeys.writeObserver(ctx, origin),
    automation,
  );
}
