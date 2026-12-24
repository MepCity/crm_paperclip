import { getAccessSnapshot } from "../access";
import { catalogueNameOf } from "../access/catalogue";
import { recordSettingChanges } from "../audit-log";
import { ForbiddenError, ValidationError } from "../errors";
import type { FieldValue, RecordService } from "../records/contract";
import type { OrgContext } from "../tenancy/types";

/** One page of a list at most, so that a whole module is not opened by one request. */
export const REVEAL_LIMIT = 200;

/** Characters of a name in the log, where the record and its fields share one column. */
const NAME_MAX = 100;
const FIELDS_MAX = 190;
/** The names in as many lines as the log has room for, so that none of them is cut off. */
function fieldLines(names: readonly string[]): string[] {
  const lines: string[] = [];
  for (const name of names) {
    const line = lines.at(-1);
    if (line !== undefined && line.length + 2 + name.length <= FIELDS_MAX)
      lines[lines.length - 1] = `${line}, ${name}`;
    else lines.push(name);
  }
  return lines;
}

/**
 * The real values of masked fields for somebody who may see them. The audit log names every record
 * before the first value leaves: nothing is shown without a trace.
 */
export async function revealValues(
  ctx: OrgContext,
  records: Pick<RecordService, "get">,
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
  const found = await Promise.all(ids.map((id) => records.get(module, id)));
  const lines = fieldLines(names);
  await recordSettingChanges(
    ctx,
    found.flatMap((record) =>
      lines.map((fields) => ({
        area: "field_masking" as const,
        action: "revealed" as const,
        module,
        targetId: record.id,
        // The screen of the log gives the fields the names its reader knows them by.
        targetName: `${nameOf(record).slice(0, NAME_MAX)} · ${fields}`,
      })),
    ),
  );
  return found.map((record) => ({
    id: record.id,
    fields: Object.fromEntries(names.map((name) => [name, record.fields[name] ?? null])),
  }));
}
