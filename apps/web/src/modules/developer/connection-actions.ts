"use server";

import {
  callConnection,
  connectionUses,
  createConnection,
  deleteConnection,
  updateConnection,
} from "@crm/core/connections";
import type { Connection, ConnectionInput } from "@crm/core/connections/model";
import { requireFunctionAdmin } from "@crm/core/functions";
import type { NamedBy } from "@crm/core/variables/model";
import { requireActionPermission } from "@/lib/access/action-guard";
import { answered, type Result } from "@/modules/functions/result";
import { noteSettings } from "@/server/audit-log/record";

export async function saveConnection(
  orgSlug: string,
  input: ConnectionInput,
  existing?: { id: string; revision: number },
): Promise<Result<Connection>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const saved = existing
      ? await updateConnection(ctx, existing.id, input, existing.revision)
      : await createConnection(ctx, input);
    await noteSettings(ctx, {
      area: "connections",
      action: existing ? "updated" : "created",
      targetId: saved.id,
      targetName: saved.name,
    });
    return saved;
  });
}

export async function removeConnection(orgSlug: string, id: string): Promise<Result<null>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    const gone = await deleteConnection(ctx, id);
    await noteSettings(ctx, {
      area: "connections",
      action: "deleted",
      targetId: gone.id,
      targetName: gone.name,
    });
    return null;
  });
}

/** The first characters of an answer are enough to see whether the connection works. */
const SHOWN = 2_000;

export async function testConnection(
  orgSlug: string,
  connection: string,
  url: string,
): Promise<Result<{ status: number; body: string }>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    await requireFunctionAdmin(ctx);
    const { status, body } = await callConnection(ctx, { connection, url });
    const text = typeof body === "string" ? body : JSON.stringify(body, null, 2);
    return { status, body: text.slice(0, SHOWN) };
  });
}

export async function loadConnectionUses(orgSlug: string, id: string): Promise<Result<NamedBy[]>> {
  return answered(orgSlug, async (ctx) => {
    await requireActionPermission(ctx, { admin: "manageAutomation" });
    return connectionUses(ctx, id);
  });
}
