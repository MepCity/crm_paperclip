import type { AccessSnapshot } from "../../../access/types";
import { ApprovalService, accessApproverDirectory } from "../../../approvals";
import { createJourneysService } from "../../../journeys";
import type { OrgContext } from "../../../tenancy/types";
import { createFixtureRecordService } from "../../fixture";
import { combineWriteObservers, type RecordWriteObserver } from "../../write-observer";

export const approvals = new ApprovalService({
  directory: accessApproverDirectory,
  systemRecords: (ctx) => createFixtureRecordService(ctx, { system: true }),
});
export const journeys = createJourneysService({
  accessSnapshotProvider: async () =>
    ({
      profileKind: "administrator",
      permissions: { modules: {}, admin: {} },
    }) as unknown as AccessSnapshot,
});

/** The real observers of the application, as both test processes install them. */
export function realObserver(ctx: OrgContext): RecordWriteObserver {
  return combineWriteObservers(approvals.writeObserver(ctx), journeys.writeObserver(ctx));
}
