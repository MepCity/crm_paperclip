import { sql } from "drizzle-orm";
import { errorText, NotFoundError, ValidationError } from "../errors";
import { cleanPicture } from "../picture-clean";
import type { PictureType } from "../picture-type";
import { requireCurrentAdmin, withOrg } from "./index";
import { LOGO_BYTES } from "./logo-limit";
import type { OrgContext } from "./types";

/** Null without a logo; otherwise a text that is another one after every change. */
export async function getOrganizationLogoVersion(ctx: OrgContext): Promise<string | null> {
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute<{ version: string }>(
      sql`SELECT (extract(epoch FROM updated_at) * 1000000)::bigint::text AS version
        FROM organization_logos WHERE organization_id = ${ctx.orgId}`,
    ),
  );
  return rows[0]?.version ?? null;
}

export async function getOrganizationLogo(
  ctx: OrgContext,
): Promise<{ type: PictureType; bytes: Uint8Array }> {
  const { rows } = await withOrg(ctx, (tx) =>
    tx.execute<{ type: PictureType; content: Buffer }>(
      sql`SELECT type, content FROM organization_logos WHERE organization_id = ${ctx.orgId}`,
    ),
  );
  const [row] = rows;
  if (!row) throw new NotFoundError(errorText("logoNotFound", "There is no company logo."));
  return { type: row.type, bytes: row.content };
}

/** Stores the logo in place of an earlier one; administrators only. */
export async function setOrganizationLogo(ctx: OrgContext, bytes: Uint8Array): Promise<void> {
  if (!bytes.length || bytes.length > LOGO_BYTES) throw new ValidationError({ file: ["size"] });
  const picture = cleanPicture(bytes);
  if (typeof picture === "string") throw new ValidationError({ file: [picture] });
  await withOrg(ctx, async (tx) => {
    await requireCurrentAdmin(tx, ctx);
    await tx.execute(sql`INSERT INTO organization_logos
        (organization_id, type, content, updated_by)
      VALUES (${ctx.orgId}, ${picture.type}, ${picture.bytes}, ${ctx.userId})
      ON CONFLICT (organization_id) DO UPDATE SET type = excluded.type,
        content = excluded.content, updated_by = excluded.updated_by,
        updated_at = clock_timestamp()`);
  });
}

/** False when there was none. */
export async function removeOrganizationLogo(ctx: OrgContext): Promise<boolean> {
  return withOrg(ctx, async (tx) => {
    await requireCurrentAdmin(tx, ctx);
    const { rowCount } = await tx.execute(
      sql`DELETE FROM organization_logos WHERE organization_id = ${ctx.orgId}`,
    );
    return (rowCount ?? 0) > 0;
  });
}
