"use server";

import { ValidationError } from "@crm/core/errors";
import { revalidatePath } from "next/cache";
import type {
  BinMutationResult,
  BinReadResult,
  BinSearch,
} from "@/components/records/recycle-bin/contracts";
import { requireActionPermission } from "@/lib/access/action-guard";
import { actionErrorState } from "@/lib/action-language";
import { getRecycleBinService } from "@/lib/recycle-bin";
import { requireOrgContext } from "@/lib/session";
import { notingPurge } from "@/server/audit-log/purge";

export async function listRecycleBinAction(
  orgSlug: string,
  search: BinSearch,
  page: number,
  perPage: number,
): Promise<BinReadResult> {
  const context = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(context, {
      memberOnly: "Lists the entries the actor deleted; the service widens it with dataManagement.",
    });
    if (search.nameOperator !== "contains" || search.deletedByOperator !== "contains")
      throw new ValidationError({ search: ["Choose a supported search operator."] });
    if (!search.date && search.time && search.time !== "01:00")
      throw new ValidationError({ date: ["Enter a date to search by Deleted Time."] });
    if (search.date && !/^\d{2}\.\d{2}\.\d{4}$/.test(search.date))
      throw new ValidationError({ date: ["Enter a full date."] });
    const date = search.date ? search.date.split(".").reverse().join("-") : undefined;
    const result = await getRecycleBinService(context).list({
      name: search.name || undefined,
      module: search.module || undefined,
      deletedByContains: search.deletedBy || undefined,
      deletedOn: date ? { date, time: search.time || undefined } : undefined,
      page,
      perPage,
    });
    return { status: "success", ...result };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}

export async function mutateRecycleBinAction(
  orgSlug: string,
  action: "restore" | "delete" | "empty",
  ids: readonly string[],
): Promise<BinMutationResult> {
  const context = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(
      context,
      action === "restore"
        ? { memberOnly: "The service checks delete on the original module and the deleter." }
        : { admin: "dataManagement" },
    );
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id))
      throw new ValidationError({ selection: ["Choose valid records."] });
    const service = getRecycleBinService(context);
    if (action !== "empty" && ids.length === 0)
      throw new ValidationError({ selection: ["Select at least one record."] });
    if (action === "restore") await service.restore(ids);
    else if (action === "delete") await notingPurge(context, ids, () => service.purge(ids));
    else if (action === "empty") await notingPurge(context, null, () => service.empty());
    else throw new ValidationError({ action: ["Choose a supported action."] });
    revalidatePath(`/crm/${orgSlug}`, "layout");
    return { status: "success" };
  } catch (error) {
    const state = await actionErrorState(error);
    if (state.status !== "error") throw error;
    return state;
  }
}
