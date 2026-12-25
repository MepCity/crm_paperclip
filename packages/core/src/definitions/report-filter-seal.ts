import { hkdfSync } from "node:crypto";
import { parseEnv } from "../env";
import type { Criteria } from "../records/contract";
import { createAesGcmSecretBox, SecretBoxError } from "../secrets/secret-box";
import type { OrgContext } from "../tenancy/types";
import { relationKey } from "./report-relations";
import type { JoinedReportPart } from "./types";

/** An editor can carry an unreadable filter back to the server without seeing its values. */
function filterSeal(ctx: OrgContext, part: JoinedReportPart) {
  const key = Buffer.from(
    hkdfSync("sha256", parseEnv(process.env).APP_SECRET, "", "report filter v1", 32),
  );
  const box = createAesGcmSecretBox({ keys: new Map([["app", key]]), activeKeyId: "app" });
  const purpose = JSON.stringify([
    "joined-report-filter",
    ctx.userId,
    part.module,
    (part.related ?? []).map(relationKey),
  ]);
  return { box, aad: { organizationId: ctx.orgId, purpose } };
}

export function sealReportFilter(ctx: OrgContext, part: JoinedReportPart): string {
  const { box, aad } = filterSeal(ctx, part);
  return box.seal(JSON.stringify(part.criteria), aad);
}

export function openReportFilter(
  ctx: OrgContext,
  part: JoinedReportPart,
  sealed: string,
): Criteria {
  const { box, aad } = filterSeal(ctx, part);
  try {
    return JSON.parse(box.open(sealed, aad));
  } catch (error) {
    if (error instanceof SecretBoxError || error instanceof SyntaxError)
      throw { definitionCode: "validation" };
    throw error;
  }
}
