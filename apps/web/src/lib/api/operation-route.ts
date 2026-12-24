import { listFormerMembers, listMembers } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import { NotFoundError } from "@crm/core/errors";
import { viewUserStates } from "@crm/core/records/view-states";
import { pickableUserIds } from "@/lib/access/pickable-users";
import { getAttribution } from "@/lib/ads";
import { assignOwner } from "@/lib/automation";
import { getCustomizationService } from "@/lib/customization";
import { getPageRecords } from "@/lib/records";
import { shareSubjects } from "@/lib/share-subjects";
import { moveLeadMailToContact } from "@/server/mail/service";
import { errorLocalizer } from "./error-language";
import { operationPermission } from "./route-permissions";
import { apiRoute, errorLanguage } from "./server";
import type { Operation } from "./wire/operations";

/** Binds a wire operation to the authenticated, organization-scoped services. */
export function operationRoute(operation: Operation) {
  return apiRoute(
    async (input) => {
      if (input.params.module?.toLowerCase() === "documents") throw new NotFoundError();
      const result = await operation.run(
        {
          // A page offers to lift the masks its reader may lift; a program gets those values at once.
          records: getPageRecords(input.ctx),
          members: () => listMembers(input.ctx),
          formerMembers: () => listFormerMembers(input.ctx),
          pickableUserIds: () => pickableUserIds(input.ctx),
          assignOwner: (module, ruleId, fields) => assignOwner(input.ctx, module, ruleId, fields),
          viewStates: {
            list: (module) => viewUserStates.list(input.ctx, module),
            change: (module, viewId, change) =>
              viewUserStates.change(input.ctx, module, viewId, change),
            changeModule: (module, change) =>
              viewUserStates.changeModule(input.ctx, module, change),
            lockReady: (module, viewId, locked) =>
              viewUserStates.lockReady(input.ctx, module, viewId, locked),
            mayLockReady: async () => {
              const { profileKind } = await getAccessSnapshot(input.ctx);
              return profileKind === "administrator";
            },
          },
          shareSubjects: () => shareSubjects(input.ctx),
          customization: () => getCustomizationService(input.ctx),
          localizer: async () => errorLocalizer(await errorLanguage(input.ctx.userId)),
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
      );
      return result.status === 200 || result.status === 204
        ? result.body
        : Response.json(result.body, {
            status: result.status,
            headers: { "Cache-Control": "no-store" },
          });
    },
    { permission: operationPermission(operation.method, operation.path) },
  );
}
