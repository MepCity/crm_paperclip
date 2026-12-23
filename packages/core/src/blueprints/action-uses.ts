import type { ActionUse } from "../automation/model";
import type { OrgContext } from "../tenancy/types";
import { blueprintStore } from "./store";

/** Blueprints that name saved actions, by action id; drafts count, they may be published any time. */
export async function blueprintActionUses(
  ctx: OrgContext,
): Promise<ReadonlyMap<string, readonly ActionUse[]>> {
  const store = await blueprintStore(ctx, () => new Date());
  const uses = new Map<string, ActionUse[]>();
  for (const { id, name, removed, published, draft } of store.blueprints.values()) {
    if (removed) continue;
    const named = [...(published?.transitions ?? []), ...(draft?.transitions ?? [])].flatMap(
      ({ after }) => after.flatMap((action) => (action.kind === "saved" ? [action.actionId] : [])),
    );
    for (const action of new Set(named))
      uses.set(action, [...(uses.get(action) ?? []), { kind: "blueprint", id, name }]);
  }
  return uses;
}
