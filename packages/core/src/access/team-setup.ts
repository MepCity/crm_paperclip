import { type AccessLoader, configures } from "../access-gate";
import { isAppModule, modulesOfClosed } from "../apps/model";
import { errorText, NotFoundError } from "../errors";
import type { OrgContext } from "../tenancy/types";
import { getAccessSnapshot } from "./context";
import { closedTeamModules } from "./evaluate";
import type { AccessSnapshot } from "./types";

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

/**
 * The modules somebody does not open: those of other teams and of apps that are not installed. For
 * lists that name modules without their records.
 */
export const closedModules = async (ctx: OrgContext): Promise<ReadonlySet<string>> =>
  new Set(closedTeamModules(await getAccessSnapshot(ctx)));

/**
 * The team modules whose setup is closed to this person (ADR 0046). A right of the organization
 * such as managing automation does not reach into a team module: a rule or a design there could
 * hand its records to anybody. Only the module's own administrators set it up. What belongs to a
 * module of an app that is not installed is closed to everybody (ADR 0059).
 */
export async function closedSetups(
  ctx: OrgContext,
  load: AccessLoader = getAccessSnapshot,
): Promise<ReadonlySet<string>> {
  const snapshot = await load(ctx);
  return new Set([
    ...modulesOfClosed(snapshot.closedApps),
    ...(ctx.role === "admin" ? [] : teamSetups(snapshot)),
  ]);
}
const teamSetups = (snapshot: AccessSnapshot): string[] =>
  [...(snapshot.teamModules?.keys() ?? [])].filter((module) => !configures(snapshot, module));

/** The same without the modules of apps, for what tells that a team module is behind something. */
export async function closedTeamSetups(
  ctx: OrgContext,
  load: AccessLoader = getAccessSnapshot,
): Promise<ReadonlySet<string>> {
  return new Set(ctx.role === "admin" ? [] : teamSetups(await load(ctx)));
}

/** Administrators set up every module but those of an app, so nothing else has to be looked up. */
const mayBeClosed = (ctx: OrgContext, modules: readonly (string | null | undefined)[]): boolean =>
  ctx.role !== "admin" || modules.some((module) => module && isAppModule(module));

/** Answers like for a module that is not there; `missing` is what the thing itself would say. */
export async function assertSetupOpen(
  ctx: OrgContext,
  modules: readonly (string | null | undefined)[],
  missing: () => Error = () => new NotFoundError(errorText("moduleNotFound", "Module not found.")),
): Promise<void> {
  if (!mayBeClosed(ctx, modules)) return;
  const closed = await closedSetups(ctx);
  if (closed.size && modules.some((module) => module && closed.has(module))) throw missing();
}

/** Leaves out what belongs to a team module the person does not set up. */
export async function openSetups<T extends { module: string | null }>(
  ctx: OrgContext,
  rows: readonly T[],
): Promise<T[]> {
  if (
    !mayBeClosed(
      ctx,
      rows.map(({ module }) => module),
    )
  )
    return [...rows];
  const closed = await closedSetups(ctx);
  return rows.filter(({ module }) => !module || !closed.has(module));
}
