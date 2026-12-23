import type { OrgContext } from "../tenancy/types";
import { blueprintStore } from "./store";

/** Transitions that ask for a kiosk, by kiosk id; drafts count, they may be published any time. */
export async function blueprintKioskUses(
  ctx: OrgContext,
): Promise<ReadonlyMap<string, readonly { kind: "blueprint"; title: string }[]>> {
  const store = await blueprintStore(ctx, () => new Date());
  const uses = new Map<string, { kind: "blueprint"; title: string }[]>();
  for (const { name, removed, published, draft } of store.blueprints.values()) {
    if (removed) continue;
    for (const transition of [...(published?.transitions ?? []), ...(draft?.transitions ?? [])])
      for (const item of transition.during) {
        if (item.kind !== "kiosk") continue;
        const title = `${name}: ${transition.name}`;
        const list = uses.get(item.kiosk) ?? [];
        if (!list.some((use) => use.title === title)) list.push({ kind: "blueprint", title });
        uses.set(item.kiosk, list);
      }
  }
  return uses;
}
