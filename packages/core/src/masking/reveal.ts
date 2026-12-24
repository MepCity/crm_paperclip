import { getAccessSnapshot } from "../access";
import { catalogueNameOf } from "../access/catalogue";
import { recordSettingChanges } from "../audit-log";
import { ForbiddenError, ValidationError } from "../errors";
import type { FieldValue, RecordService } from "../records/contract";
import type { OrgContext } from "../tenancy/types";

/** One page of a list at most, so that a whole module is not opened by one request. */
export const REVEAL_LIMIT = 200;

/**
 * The real values of masked fields for somebody who may see them. The audit log names every record
 * before the first value leaves: nothing is shown without a trace.
 */
export async function revealValues(
  ctx: OrgContext,
  records: Pick<RecordService, "get" | "getModule">,
  module: string,
  request: { ids: readonly string[]; fields: readonly string[] },
  nameOf: (record: { id: string; fields: Readonly<Record<string, FieldValue>> }) => string,
): Promise<{ id: string; fields: Record<string, FieldValue> }[]> {
  const ids = [...new Set(request.ids)];
  const names = [...new Set(request.fields)];
  if (!ids.length || ids.length > REVEAL_LIMIT) throw new ValidationError({ ids: ["1–200"] });
  if (!names.length) throw new ValidationError({ fields: ["1+"] });
  const masks = (await getAccessSnapshot(ctx)).masks?.get(catalogueNameOf(module));
  if (!names.every((name) => masks?.get(name)?.open)) throw new ForbiddenError();
  const [{ fields }, found] = await Promise.all([
    records.getModule(module),
    Promise.all(ids.map((id) => records.get(module, id))),
  ]);
  const labels = names.map((name) => fields.find(({ apiName }) => apiName === name)?.label ?? name);
  await recordSettingChanges(
    ctx,
    found.map((record) => ({
      area: "field_masking",
      action: "revealed",
      module,
      targetId: record.id,
      targetName: `${nameOf(record)} · ${labels.join(", ")}`,
    })),
  );
  return found.map((record) => ({
    id: record.id,
    fields: Object.fromEntries(names.map((name) => [name, record.fields[name] ?? null])),
  }));
}
