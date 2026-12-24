import type { AccessSnapshot } from "../access/types";
import type { OrgContext } from "../tenancy/types";

/**
 * The rights of somebody who shared a record together with its related records: nobody opens more
 * of those than they can open themselves. Null for somebody who has left the organization. The
 * application installs it once per process.
 */
export type SharerAccess = (ctx: OrgContext, userId: string) => Promise<AccessSnapshot | null>;

const key = Symbol.for("mepcity.records.sharer-access");
const runtime = globalThis as { [key]?: SharerAccess };

export function installSharerAccess(access: SharerAccess | undefined): void {
  runtime[key] = access;
}

/** Nobody in plain memory, where people have no roles and profiles. */
export const sharerAccess: SharerAccess = async (ctx, userId) =>
  (await runtime[key]?.(ctx, userId)) ?? null;
