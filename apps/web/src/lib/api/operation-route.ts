import { listFormerMembers, listMembers, type OrgContext } from "@crm/core";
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
import { revalidated } from "./revalidated";
import { operationPermission } from "./route-permissions";
import { apiRoute, errorLanguage } from "./server";
import type { Operation, OperationDeps, OperationRequest } from "./wire/operations";

/** What the operations of the API work with: everything has the rights of the signed-in person. */
export const operationDeps = (
  ctx: OrgContext,
  /** The service of the unit that the operation is a part of. */
  unit?: ReturnType<typeof getPageRecords>,
): OperationDeps => ({
  // A page offers to lift the masks its reader may lift; a program gets those values at once.
  records: unit ? getPageRecords(ctx, unit) : getPageRecords(ctx),
  members: () => listMembers(ctx),
  formerMembers: () => listFormerMembers(ctx),
  pickableUserIds: () => pickableUserIds(ctx),
  assignOwner: (module, ruleId, fields) => assignOwner(ctx, module, ruleId, fields),
  viewStates: {
    list: (module) => viewUserStates.list(ctx, module),
    change: (module, viewId, change) => viewUserStates.change(ctx, module, viewId, change),
    changeModule: (module, change) => viewUserStates.changeModule(ctx, module, change),
    lockReady: (module, view, locked) => viewUserStates.lockReady(ctx, module, view, locked),
    mayLockReady: async () => (await getAccessSnapshot(ctx)).profileKind === "administrator",
  },
  shareSubjects: () => shareSubjects(ctx),
  customization: () => getCustomizationService(ctx),
  localizer: async () => errorLocalizer(await errorLanguage(ctx.userId)),
  afterLeadConvert: async (leadId, result) => {
    // The record store commits first; the copy must not turn a committed
    // conversion into an error response (same rule as write observers).
    try {
      await getAttribution().copyOnConversion(ctx, leadId, result);
    } catch (error) {
      console.error("Ad attribution copy on lead conversion failed", error);
    }
    try {
      if (result.contactId) await moveLeadMailToContact(ctx, leadId, result.contactId);
    } catch (error) {
      console.error("Moving emails on lead conversion failed", error);
    }
  },
});

/** Dispatches an authorized operation for either the API or a server-rendered page. */
export function runOperation(
  operation: Operation,
  deps: () => OperationDeps,
  input: OperationRequest,
) {
  if (input.params?.module?.toLowerCase() === "documents") throw new NotFoundError();
  return operation.run(deps(), input);
}

/** Binds a wire operation to the authenticated, organization-scoped services. */
export function operationRoute(operation: Operation) {
  return apiRoute(
    async (input) => {
      const result = await runOperation(operation, () => operationDeps(input.ctx), input);
      if (operation.revalidates && result.status === 200)
        return revalidated(input.request, result.body);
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
