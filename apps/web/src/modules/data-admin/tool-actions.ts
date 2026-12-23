"use server";

import { userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import {
  type AdminTool,
  type AdminToolDeletion,
  type AdminToolItem,
  type Criterion,
  listDeletions,
} from "@crm/core/data-admin";
import { parseInput } from "@crm/core/errors";
import { addDays, DEFAULT_ORGANIZATION_TIME_ZONE, startOfZonedDay } from "@crm/core/format";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActionPermission } from "@/lib/access/action-guard";
import type { ActionState } from "@/lib/action";
import { actionErrorState } from "@/lib/action-language";
import { requireOrgContext } from "@/lib/session";
import { noteSettings } from "@/server/audit-log/record";
import { deleteUnused, findUnused, openTools, toolArea } from "@/server/data-admin/admin-tools";

type Failure = Extract<ActionState, { status: "error" }>;
type Answer<T> = Failure | ({ status: "success" } & T);
/** Items name their people by id; the screen shows names. */
type Names = Record<string, string>;

export async function searchUnused(
  orgSlug: string,
  tool: AdminTool,
  criteria: Criterion[],
): Promise<Answer<{ items: AdminToolItem[]; names: Names }>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "dataManagement" });
    const [items, names] = await Promise.all([findUnused(ctx, tool, criteria), userNameMap(ctx)]);
    return { status: "success", items, names: Object.fromEntries(names) };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}

export async function removeUnused(
  orgSlug: string,
  tool: AdminTool,
  criteria: Criterion[],
  ids: string[],
): Promise<Answer<{ deleted: number; kept: string[] }>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "dataManagement" });
    const result = await deleteUnused(ctx, tool, criteria, ids);
    await noteSettings(
      ctx,
      ...result.deleted.map(({ id, name, module }) => ({
        area: toolArea(result.tool),
        action: "deleted" as const,
        module,
        targetId: id,
        targetName: name,
      })),
    );
    revalidatePath(`/crm/${orgSlug}`, "layout");
    return {
      status: "success",
      deleted: result.deleted.length,
      kept: result.kept.map(({ id, name }) => name ?? id),
    };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}

const day = z.iso.date().nullable();
const historyQuery = z.object({ tool: z.string().nullable(), from: day, to: day });

export async function readDeletions(
  orgSlug: string,
  input: { tool: AdminTool | null; from: string | null; to: string | null },
): Promise<Answer<{ entries: AdminToolDeletion[]; names: Names }>> {
  const ctx = await requireOrgContext(orgSlug);
  try {
    await requireActionPermission(ctx, { admin: "dataManagement" });
    const { tool, from, to } = parseInput(historyQuery, input);
    const zone = ctx.timeZone ?? DEFAULT_ORGANIZATION_TIME_ZONE;
    // Names of roles or rules are for those who may open that feature.
    const tools = openTools(await getAccessSnapshot(ctx)).filter(
      (open) => tool === null || open === tool,
    );
    const [entries, names] = await Promise.all([
      listDeletions(ctx, {
        tools,
        from: from ? new Date(startOfZonedDay(from, zone)) : null,
        before: to ? new Date(startOfZonedDay(addDays(to, 1), zone)) : null,
      }),
      userNameMap(ctx),
    ]);
    return { status: "success", entries, names: Object.fromEntries(names) };
  } catch (error) {
    return (await actionErrorState(error)) as Failure;
  }
}
