import { schema } from "@crm/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type Row, rowsOf } from "../approvals/shared";
import { getDb } from "../database";
import { zonedDay } from "../format";
import { hashToken, isTokenShape } from "../portals/auth/tokens";
import { recordStoreOf } from "../records/fixture/people";
import { systemOrgContext, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import { checkRateLimit } from "../webforms/rate-limit";
import {
  COMPLIANCE_LIMITS,
  CONTACT_CHANNELS,
  type ConsentForm,
  REQUEST_TYPES,
  type RequestType,
} from "./model";
import { storeConsent, storeRequest } from "./records";
import { readSettings } from "./settings";

/**
 * What a link opens. It names the organization and never the person, and every link that opens
 * nothing (unknown, answered, expired, of an erased person) gets the same `null`.
 */
export interface PublicPage {
  purpose: "consent" | "request";
  language: "tr" | "en";
  organization: string;
  form: ConsentForm;
  types: RequestType[];
}
export type PublicAnswer =
  | { agree: boolean; channels: string[] }
  | { types: string[]; note: string };

async function organizationOf(token: unknown): Promise<{ ctx: OrgContext; link: string } | null> {
  if (!isTokenShape(token)) return null;
  const [key] = await getDb()
    .select({
      orgId: schema.publicEndpointKeys.organizationId,
      link: schema.publicEndpointKeys.targetId,
    })
    .from(schema.publicEndpointKeys)
    .where(
      and(
        eq(schema.publicEndpointKeys.keyHash, hashToken(token)),
        eq(schema.publicEndpointKeys.kind, "compliance"),
        isNull(schema.publicEndpointKeys.revokedAt),
      ),
    );
  return key ? { ctx: systemOrgContext(key.orgId), link: key.link } : null;
}

async function openLink(tx: Transaction, ctx: OrgContext, link: string): Promise<Row | null> {
  const [row] = rowsOf(
    await tx.execute(sql`SELECT l.*, o.name AS organization, o.time_zone FROM compliance_links l
      JOIN organizations o ON o.id = l.organization_id
      WHERE l.organization_id = ${ctx.orgId} AND l.id = ${link} AND l.used_at IS NULL
        AND l.expires_at > now() FOR UPDATE OF l`),
  );
  if (!row) return null;
  const settings = await readSettings(tx, ctx.orgId);
  const module = String(row.module);
  if (!settings.enabled || !settings.modules.includes(module)) return null;
  const store = await recordStoreOf(ctx);
  return store.modules.get(module)?.records.has(String(row.record_id)) ? row : null;
}

export async function publicPage(token: unknown, clientHash: string): Promise<PublicPage | null> {
  const found = await organizationOf(token);
  if (!found) return null;
  const { ctx, link } = found;
  return withOrg(ctx, async (tx) => {
    const { allowed } = await checkRateLimit(tx, {
      orgId: ctx.orgId,
      formId: `compliance-${link}`,
      clientHash,
      isRender: true,
    });
    const row = allowed ? await openLink(tx, ctx, link) : null;
    if (!row) return null;
    const language = row.language as PublicPage["language"];
    return {
      purpose: row.purpose as PublicPage["purpose"],
      language,
      organization: String(row.organization),
      form: (await readSettings(tx, ctx.orgId)).forms[language],
      types: row.types as RequestType[],
    };
  });
}

/** Takes the answer of the person, once. False when the link opens nothing (any more). */
export async function answerPublicPage(
  token: unknown,
  answer: PublicAnswer,
  now = new Date(),
): Promise<boolean> {
  const found = await organizationOf(token);
  if (!found) return false;
  const { ctx, link } = found;
  return withOrg(ctx, async (tx) => {
    const row = await openLink(tx, ctx, link);
    if (!row) return false;
    const settings = await readSettings(tx, ctx.orgId);
    if (row.purpose === "consent") {
      if (!("agree" in answer)) return false;
      const { channels } = settings.forms[row.language as "tr" | "en"];
      await storeConsent(tx, ctx.orgId, settings, String(row.subject), {
        status: answer.agree ? "obtained" : "refused",
        method: "link",
        givenOn: zonedDay(now, String(row.time_zone)),
        note: "",
        channels: answer.agree
          ? CONTACT_CHANNELS.filter(
              (one) => channels.includes(one) && answer.channels.includes(one),
            )
          : [],
        actorId: null,
      });
    } else {
      if (!("types" in answer)) return false;
      const offered = row.types as RequestType[];
      const types = REQUEST_TYPES.filter(
        (type) => offered.includes(type) && answer.types.includes(type),
      );
      if (!types.length) return false;
      const target = { module: String(row.module), id: String(row.record_id) };
      for (const type of types)
        await storeRequest(
          tx,
          ctx.orgId,
          target,
          type,
          "link",
          answer.note.slice(0, COMPLIANCE_LIMITS.text),
          null,
        );
    }
    await tx.execute(sql`UPDATE compliance_links SET used_at = now()
      WHERE organization_id = ${ctx.orgId} AND id = ${link}`);
    await tx.execute(sql`UPDATE public_endpoint_keys SET revoked_at = now()
      WHERE organization_id = ${ctx.orgId} AND kind = 'compliance' AND target_id = ${link}`);
    return true;
  });
}
