import { type AccessLoader, configures } from "../access-gate";
import { errorText, NotFoundError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import { getAccessSnapshot } from "./context";
import { closedTeamModules } from "./evaluate";

/** Whether the module belongs to a team instead of the whole organization. */
export const isTeamModule = async (ctx: OrgContext, module: string): Promise<boolean> =>
  (await getAccessSnapshot(ctx)).teamModules?.has(module) ?? false;

/**
 * The module that a log names for something working with several: a team module among them comes
 * first, because whoever does not open it is told nothing about the entry.
 */
export async function loggedModule(
  ctx: OrgContext,
  modules: readonly (string | null)[],
): Promise<string | undefined> {
  const { teamModules } = await getAccessSnapshot(ctx);
  return (modules.find((module) => module && teamModules?.has(module)) ?? modules[0]) || undefined;
}

/** The team modules somebody does not open, for lists that name modules without their records. */
export async function closedModules(ctx: OrgContext): Promise<ReadonlySet<string>> {
  return ctx.role === "admin"
    ? new Set()
    : new Set(closedTeamModules(await getAccessSnapshot(ctx)));
}

/**
 * The team modules whose setup is closed to this person (ADR 0046). A right of the organization
 * such as managing automation does not reach into a team module: a rule or a design there could
 * hand its records to anybody. Only the module's own administrators set it up.
 */
export async function closedSetups(
  ctx: OrgContext,
  load: AccessLoader = getAccessSnapshot,
): Promise<ReadonlySet<string>> {
  if (ctx.role === "admin") return new Set();
  const snapshot = await load(ctx);
  return new Set(
    [...(snapshot.teamModules?.keys() ?? [])].filter((module) => !configures(snapshot, module)),
  );
}

/** Answers like for a module that is not there; `missing` is what the thing itself would say. */
export async function assertSetupOpen(
  ctx: OrgContext,
  modules: readonly (string | null | undefined)[],
  missing: () => Error = () => new NotFoundError(errorText("moduleNotFound", "Module not found.")),
): Promise<void> {
  const closed = await closedSetups(ctx);
  if (closed.size && modules.some((module) => module && closed.has(module))) throw missing();
}

/** Leaves out what belongs to a team module the person does not set up. */
export async function openSetups<T extends { module: string | null }>(
  ctx: OrgContext,
  rows: readonly T[],
): Promise<T[]> {
  const closed = await closedSetups(ctx);
  return rows.filter(({ module }) => !module || !closed.has(module));
}
