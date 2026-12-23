import { listMemberIds, systemOrgContext } from "@crm/core";
import { catalogueNameOf, fieldAccess, getAccessSnapshot } from "@crm/core/access";
import { isAppError } from "@crm/core/errors";
import { isJsonObject, type OrgContext } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { keyOfRecord, type SignalReader, Signals } from "@crm/core/signals";
import { jobQueue } from "@/server/automation/queue";
import { getCustomizationCoordinator } from "./customization";
import { scoringRules } from "./scoring-rules";

/**
 * What one person may see at this moment, read as everywhere else in the application. The access
 * is loaded anew for each request, so a change of rights holds from the next look on.
 */
export async function signalReader({
  orgId,
  userId,
}: Pick<OrgContext, "orgId" | "userId">): Promise<SignalReader> {
  const ctx: OrgContext = { ...systemOrgContext(orgId, userId), role: "member" };
  const access = await getAccessSnapshot(ctx);
  const records = createFixtureRecordService(ctx, {
    schema: getCustomizationCoordinator(),
    access: async () => access,
    listMemberIds: () => listMemberIds(orgId),
  });
  return {
    scan: (module, query) => records.scan(module, query),
    isHidden: (module, field) => fieldAccess(access, catalogueNameOf(module), field) === "hidden",
  };
}

/** Requests and the worker load separate module copies; they ask for one delivery together. */
const shared = globalThis as { __crmSignals?: Signals };

export function getSignals(): Signals {
  shared.__crmSignals ??= new Signals({
    jobQueue,
    readerFor: (orgId, userId) => signalReader({ orgId, userId }),
    async ownersOf(orgId, wanted) {
      const records = createFixtureRecordService(systemOrgContext(orgId), {
        system: true,
        schema: getCustomizationCoordinator(),
        listMemberIds: () => listMemberIds(orgId),
      });
      const owners = new Map<string, string>();
      for (const module of new Set(wanted.map((ref) => ref.module))) {
        const ids = new Set(wanted.filter((ref) => ref.module === module).map(({ id }) => id));
        // Notes and campaign members have the owner of their record, who is asked for anyway.
        const found = await records.scan(module, { ids }).catch((error: unknown) => {
          if (isAppError(error)) return [];
          throw error;
        });
        for (const record of found) {
          const owner = record?.fields.Owner;
          const id = isJsonObject(owner) ? owner.id : owner;
          if (record && typeof id === "string")
            owners.set(keyOfRecord({ module, id: record.id }), id);
        }
      }
      return owners;
    },
    score: (orgId, signals) =>
      scoringRules(systemOrgContext(orgId)).countSignals(
        signals.map(({ id, source, record }) => ({
          id,
          source,
          module: record.module,
          recordId: record.id,
        })),
      ),
  });
  return shared.__crmSignals;
}
