"use server";

import { requireFunctionAdmin } from "@crm/core/functions";
import {
  createQuery,
  deleteQuery,
  type QueryResult,
  queryUses,
  updateQuery,
} from "@crm/core/queries";
import type { QueryInput, StoredQuery } from "@crm/core/queries/model";
import type { FieldDefinition } from "@crm/core/records";
import type { NamedBy } from "@crm/core/variables/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { getRecordService } from "@/lib/records";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";
import { answerQuery, validateQuery } from "@/server/developer/queries";

export async function saveQuery(
  orgSlug: string,
  input: QueryInput,
  existing?: { id: string; revision: number },
): Promise<Result<StoredQuery>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await requireFunctionAdmin(ctx);
    // A name or text that is missing is refused with its field, before the text is read.
    if (input.text.trim()) await validateQuery(ctx, input.text);
    const saved = existing
      ? await updateQuery(ctx, existing.id, input, existing.revision)
      : await createQuery(ctx, input);
    await noteSettings(ctx, {
      area: "queries",
      action: existing ? "updated" : "created",
      targetId: saved.id,
      targetName: saved.name,
    });
    return saved;
  });
}

export async function removeQuery(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const gone = await deleteQuery(ctx, id);
    await noteSettings(ctx, {
      area: "queries",
      action: "deleted",
      targetId: gone.id,
      targetName: gone.name,
    });
    return null;
  });
}

/** Runs the text of the editor with the rights of the person who tests it. */
export async function testQuery(
  orgSlug: string,
  text: string,
  params: Record<string, string>,
): Promise<Result<QueryResult & { milliseconds: number }>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await requireFunctionAdmin(ctx);
    const start = performance.now();
    const result = await answerQuery(ctx, String(text), params);
    return { ...result, milliseconds: Math.round(performance.now() - start) };
  });
}

export async function loadModuleFields(
  orgSlug: string,
  module: string,
): Promise<Result<readonly FieldDefinition[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return (await getRecordService(ctx).getModule(module)).fields;
  });
}

export async function loadQueryUses(orgSlug: string, id: string): Promise<Result<NamedBy[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return queryUses(ctx, id);
  });
}
