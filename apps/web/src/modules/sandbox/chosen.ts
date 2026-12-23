import type { ShownChange } from "@crm/core/sandbox";

type Choice = Pick<ShownChange, "id" | "needs" | "allowed" | "obstacles">;

function closure(start: string, next: (id: string) => readonly string[]): Set<string> {
  const found = new Set([start]);
  for (const id of found) for (const other of next(id)) found.add(other);
  return found;
}

/** Changes that can be deployed together with everything they need. */
export function deployable(changes: readonly Choice[]): Set<string> {
  const byId = new Map(changes.map((change) => [change.id, change]));
  const free = (id: string) => {
    const change = byId.get(id);
    return !!change && change.allowed && change.obstacles.length === 0;
  };
  return new Set(
    changes
      .map(({ id }) => id)
      .filter((id) => [...closure(id, (one) => byId.get(one)?.needs ?? [])].every(free)),
  );
}

/** Choosing a change takes along what it needs; leaving one out drops what needs it. */
export function chooseChange(
  changes: readonly Choice[],
  chosen: ReadonlySet<string>,
  id: string,
  on: boolean,
): Set<string> {
  const byId = new Map(changes.map((change) => [change.id, change]));
  const along = closure(id, (one) =>
    on
      ? (byId.get(one)?.needs ?? [])
      : changes.filter(({ needs }) => needs.includes(one)).map((change) => change.id),
  );
  return new Set(
    on ? [...chosen, ...along] : [...chosen].filter((candidate) => !along.has(candidate)),
  );
}
