import { ConflictError, errorText } from "../errors";
import { type FieldUseKind, fieldUses } from "../records/fixture/field-uses";
import type { OrgContext } from "../tenancy/types";
import { type Item, type Items, itemId, namesOf } from "./items";

/** Definitions that are no items, so nothing else notices that a change breaks them. */
const OUTSIDE: ReadonlySet<FieldUseKind> = new Set<FieldUseKind>([
  "kanban",
  "splitView",
  "workQueue",
  "forecast",
  "scoringRule",
  "cadence",
  "journey",
  "webform",
  "autoResponse",
  "portal",
  "territory",
  "segmentation",
]);

const keyOf = (words: readonly string[]) => JSON.stringify(words);

/** Refuses to take away a field or an option that a web form, a portal or the like still uses. */
export async function assertNoOutsideUses(
  ctx: OrgContext,
  current: Items,
  { put, remove }: { put: readonly Item[]; remove: readonly Item[] },
): Promise<void> {
  const after = new Map(current);
  for (const item of remove) after.delete(itemId(item));
  for (const item of put) after.set(itemId(item), item);
  const kept = new Set([...after.values()].flatMap((item) => namesOf(item).map(keyOf)));
  const touched = [...put, ...remove].flatMap((item) => current.get(itemId(item)) ?? []);
  const gone = new Set(
    touched
      .filter(({ kind }) => kind === "field" || kind === "global_set")
      .flatMap((item) => namesOf(item).map(keyOf))
      .filter((words) => !kept.has(words)),
  );
  if (!gone.size) return;
  for (const { kind, key, module, name, value } of current.values()) {
    if (kind !== "field" || !module) continue;
    const id = key.slice(module.length + 1);
    const { field } = value as { field?: { apiName?: string } | null };
    const apiName = field?.apiName ?? id.replace(/^field:/, "");
    const retired = gone.has(keyOf([id]));
    const values = [...gone].flatMap((words) => {
      const [owner, own, option] = JSON.parse(words) as string[];
      return owner === module && own === apiName && option !== undefined ? [option] : [];
    });
    if (!retired && !values.length) continue;
    const found = await fieldUses(ctx, module, id, retired ? {} : { values });
    const uses = found.filter((use) => OUTSIDE.has(use.kind));
    if (uses.length) {
      const names = uses.map((use) => use.name || use.module).join(", ");
      throw new ConflictError(
        errorText("configurationInUse", `“${name}” is still used by: ${names}.`, {
          name,
          uses: names,
        }),
      );
    }
  }
}
