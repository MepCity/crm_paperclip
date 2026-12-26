import type { OrgContext } from "@crm/core";
import type { SettingChange } from "@crm/core/audit-log";
import { z } from "zod";
import { noteSettings } from "@/server/audit-log/record";

export const DEFINITION_ANSWER_LIMIT = 1024 * 1024;
export const idInput = z.uuid();
export const revisionInput = z.int().nonnegative().describe("Revision returned by the read tool.");
export const schemaRevisionInput = z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/);
export const idArgs = z.strictObject({ id: idInput });
export const newEffect = { destructive: false, idempotent: false };
export const changeEffect = { destructive: true, idempotent: false };

export async function noted<T extends { id: string; name: string; module?: string | null }>(
  ctx: OrgContext,
  area: SettingChange["area"],
  action: SettingChange["action"],
  item: T,
): Promise<T> {
  await noteSettings(ctx, {
    area,
    action,
    targetId: item.id,
    targetName: item.name,
    ...(item.module ? { module: item.module } : {}),
  });
  return item;
}
