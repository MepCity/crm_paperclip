import { listFormerMembers, listMembers } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import { coveredRecords } from "@crm/core/masking";
import { viewUserStates } from "@crm/core/records/view-states";
import { getAttribution } from "@/lib/ads";
import { assignOwner } from "@/lib/automation";
import { getCustomizationService } from "@/lib/customization";
import { getRecordService } from "@/lib/records";
import { shareSubjects } from "@/lib/share-subjects";
import { moveLeadMailToContact } from "@/server/mail/service";
import { channelAccess } from "./../access/channel";
import { operationPermission } from "./route-permissions";
import { apiRoute } from "./server";
import type { Operation } from "./wire/operations";

/** Binds a wire operation to the authenticated, organization-scoped services. */
export function operationRoute(operation: Operation) {
  return apiRoute(
    async (input) => {
      if (input.params.module?.toLowerCase() === "documents") throw new NotFoundError();
      return (
        await operation.run(
          {
            // A page offers to lift the masks its reader may lift; a program gets those values at once.
            records: coveredRecords(getRecordService(input.ctx), () => channelAccess(input.ctx)),
            members: () => listMembers(input.ctx),
            formerMembers: () => listFormerMembers(input.ctx),
            pickableUserIds: async () => {
              const snapshot = await getAccessSnapshot(input.ctx);
              if (
                snapshot.profileKind === "administrator" ||
                !snapshot.permissions.tools.onlyListSubordinates
              )
                return null;
              return new Set([snapshot.userId, ...snapshot.subordinateUserIds]);
            },
            assignOwner: (module, ruleId, fields) => assignOwner(input.ctx, module, ruleId, fields),
            viewStates: {
              list: (module) => viewUserStates.list(input.ctx, module),
              change: (module, viewId, change) =>
                viewUserStates.change(input.ctx, module, viewId, change),
            },
            shareSubjects: () => shareSubjects(input.ctx),
            customization: () => getCustomizationService(input.ctx),
            afterLeadConvert: async (leadId, result) => {
              // The record store commits first; the copy must not turn a committed
              // conversion into an error response (same rule as write observers).
              try {
                await getAttribution().copyOnConversion(input.ctx, leadId, result);
              } catch (error) {
                console.error("Ad attribution copy on lead conversion failed", error);
              }
              try {
                if (result.contactId)
                  await moveLeadMailToContact(input.ctx, leadId, result.contactId);
              } catch (error) {
                console.error("Moving emails on lead conversion failed", error);
              }
            },
          },
          input,
        )
      ).body;
    },
    { permission: operationPermission(operation.method, operation.path) },
  );
}
