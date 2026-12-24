import { sql } from "@crm/db";
import type { OrgTransaction } from "@crm/db/tenancy";
import { rowsOf } from "../approvals/shared";
import { drizzleQuery } from "../configuration/read";
import { type OrgContext, systemOrgContext, withOrg } from "../tenancy";
import { sha256 } from "./secrets";

/** How long a repeated call finds what it made before. Clients repeat within minutes. */
export const REQUEST_KEY_HOURS = 24;

/** Which record a call with a request key made of which content. */
export interface RequestKeys {
  /** The record of this content, when an earlier call made one; `content` is any text. */
  find(content: string): Promise<string | undefined>;
  /**
   * Notes the record inside the transaction that stores it, or in one of its own. Another server
   * process may have been faster with the same call: then nothing is noted and `taken` is thrown.
   */
  note(content: string, recordId: string, tx?: OrgTransaction): Promise<void>;
  /** Forgets a record that was not stored after all. */
  forget(content: string): Promise<void>;
}

export class RequestKeyTaken extends Error {
  override name = "RequestKeyTaken";
}

export function requestKeys(ctx: OrgContext, requestKey: string): RequestKeys {
  const request = sha256(JSON.stringify([ctx.userId, requestKey]));
  /** With the key, which is stored nowhere: short values alone could be guessed from their hash. */
  const hashOf = (content: string) => sha256(JSON.stringify([ctx.userId, requestKey, content]));
  let known: Promise<Map<string, string>> | undefined;
  /** All rows of the call at once: most calls are new and have none. */
  const read = async () =>
    withOrg(ctx, async (tx) => {
      const rows = rowsOf(
        await tx.execute(sql`
          SELECT content_hash, record_id FROM mcp_request_keys
          WHERE organization_id = ${ctx.orgId} AND request_hash = ${request}
            AND created_at > now() - make_interval(hours => ${REQUEST_KEY_HOURS})`),
      );
      return new Map(rows.map((row) => [String(row.content_hash), String(row.record_id)]));
    });
  // An old row that nobody has cleaned yet gives its place away.
  const insert = `INSERT INTO mcp_request_keys AS k
      (organization_id, request_hash, content_hash, record_id)
    VALUES ($1::uuid, $2, $3, $4)
    ON CONFLICT (organization_id, request_hash, content_hash) DO UPDATE
      SET record_id = excluded.record_id, created_at = now()
      WHERE k.created_at <= now() - make_interval(hours => ${REQUEST_KEY_HOURS})
    RETURNING record_id`;
  return {
    async find(content) {
      known ??= read();
      return (await known).get(hashOf(content));
    },
    async note(content, recordId, tx) {
      const values = [ctx.orgId, request, hashOf(content), recordId];
      const rows = tx
        ? (await tx.query(insert, values)).rows
        : await withOrg(ctx, (own) => drizzleQuery(own)(insert, values));
      if (!rows.length) {
        known = undefined;
        throw new RequestKeyTaken();
      }
    },
    async forget(content) {
      await withOrg(ctx, (tx) =>
        tx.execute(sql`
          DELETE FROM mcp_request_keys WHERE organization_id = ${ctx.orgId}
            AND request_hash = ${request} AND content_hash = ${hashOf(content)}`),
      );
    },
  };
}

/** Removes the keys that no call can use any more; the automation runs it for every organization. */
export async function pruneRequestKeys(orgId: string): Promise<void> {
  await withOrg(systemOrgContext(orgId), (tx) =>
    tx.execute(sql`
      DELETE FROM mcp_request_keys WHERE organization_id = ${orgId}
        AND created_at <= now() - make_interval(hours => ${REQUEST_KEY_HOURS})`),
  );
}
