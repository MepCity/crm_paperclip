import { sql } from "drizzle-orm";
import { iso, type Row, rowsOf } from "../approvals/shared";
import { withOrg } from "../tenancy";
import type { OrgContext } from "../tenancy/types";
import type { Kiosk, KioskPlace } from "./model";

export const kioskOf = (row: Row): Kiosk => ({
  id: String(row.id),
  name: String(row.name),
  apiName: String(row.api_name),
  description: String(row.description),
  module: (row.module as Kiosk["module"]) ?? null,
  enabled: row.enabled === true,
  draft: (row.draft as Kiosk["draft"]) ?? null,
  published: (row.published as Kiosk["published"]) ?? null,
  version: Number(row.version),
  revision: Number(row.revision),
  createdBy: String(row.created_by),
  createdAt: iso(row.created_at),
  updatedBy: String(row.updated_by),
  updatedAt: iso(row.updated_at),
});

export const placeOf = (row: Row): KioskPlace => ({
  id: String(row.id),
  kioskId: String(row.kiosk_id),
  kind: row.kind as KioskPlace["kind"],
  target: String(row.target),
  title: String(row.title),
  profileIds: row.profile_ids as string[],
});

/** Kiosks that are switched on, for screens that offer one to choose. The caller checks who asks. */
export const enabledKiosks = (
  ctx: OrgContext,
): Promise<{ id: string; name: string; module: string | null }[]> =>
  withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT id, name, module FROM kiosks
        WHERE organization_id = ${ctx.orgId} AND enabled ORDER BY name_key`),
    ).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      module: (row.module as string | null) ?? null,
    })),
  );
