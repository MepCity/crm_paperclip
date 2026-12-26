import { listMembers } from "@crm/core";
import {
  type ApprovalService,
  accessApproverDirectory,
  getApprovalService,
} from "@crm/core/approvals";
import { rulesOnlyOrigin } from "@crm/core/automation";
import type { OrgContext } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";

import { getAutomation } from "./automation";
import { getCustomizationCoordinator } from "./customization";

/**
 * The shared approval service. Its record access is the system actor's: on-approve and
 * on-reject field updates neither hit the approval lock nor open new requests. They only
 * start automation rules, once the decision is stored. Group and owner's-manager steps resolve
 * through the organisation's roles and groups.
 */
export function getApprovals(): ApprovalService {
  return getApprovalService({
    storeActions: (...args) => getAutomation().storeApprovalActions(...args),
    runActions: (orgId, runId) => getAutomation().runScheduled(orgId, runId),
    directory: accessApproverDirectory,
    systemRecords: (ctx: OrgContext, decision) =>
      createFixtureRecordService(ctx, {
        system: true,
        source: "automation",
        schema: getCustomizationCoordinator(),
        listMemberIds: async () => (await listMembers(ctx)).map((member) => member.userId),
        ...(decision
          ? {
              writeObserver: getAutomation().observer(ctx, {
                defer: decision.defer,
                origin: rulesOnlyOrigin({ processId: decision.processId }),
              }),
            }
          : {}),
      }),
  });
}

const NOBODY = "00000000-0000-0000-0000-000000000000";

/**
 * Throws for records that wait for a decision. Work the application does acts for nobody: an
 * administrator's or approver's right to edit is not its own.
 */
export const assertUnlockedForRules = (
  ctx: OrgContext,
  module: string,
  ids: readonly string[],
  operation: "update" | "delete" = "update",
  decisionRequestId?: string,
) =>
  getApprovals().assertEditable(
    { ...ctx, userId: NOBODY, role: "member" },
    module,
    ids,
    operation,
    undefined,
    decisionRequestId,
  );
