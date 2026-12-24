import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { iso, isoOrNull, isUuid, pgCode, type Row, rowsOf } from "../approvals/shared";
import { ConflictError, errorText, NotFoundError, ValidationError } from "../errors";
import { functionsNaming, type NamedBy, namedBy } from "../functions/naming";
import { parseInput, requireFunctionAdmin, stale } from "../functions/service";
import { loadSecretBoxFromEnv, type SecretBox } from "../secrets/secret-box";
import { assertNotSandbox, withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  CONNECTION_LIMITS,
  type Connection,
  type ConnectionKind,
  connectionInputSchema,
  type OutsideAnswer,
  outsideRequestSchema,
} from "./model";
import { internet, type Network, requestOutside } from "./request";

// Administrators keep connections; only the code of functions uses them (ADR 0035). A secret is
// sealed before it is stored and opened only to send a request. No answer of this file has it.

const connectionRow = (row: Row): Connection => ({
  id: String(row.id),
  name: String(row.name),
  apiName: String(row.api_name),
  description: String(row.description),
  kind: row.kind as ConnectionKind,
  hosts: row.hosts as string[],
  placement: row.placement as Connection["placement"],
  keyName: String(row.key_name ?? ""),
  userName: String(row.user_name ?? ""),
  active: row.is_active === true,
  lastUsedAt: isoOrNull(row.last_used_at),
  lastStatus: row.last_status === null ? null : Number(row.last_status),
  revision: Number(row.revision),
  updatedAt: iso(row.updated_at),
  updatedBy: String(row.updated_by),
});
/** Everything but the sealed secret. */
const COLUMNS = sql.raw(
  "id, name, api_name, description, kind, hosts, placement, key_name, user_name, is_active, last_used_at, last_status, revision, updated_at, updated_by",
);

const notFound = () => new NotFoundError(errorText("connectionNotFound", "Connection not found."));

function box(): SecretBox {
  try {
    return loadSecretBoxFromEnv();
  } catch {
    throw new ConflictError(
      errorText(
        "secretKeyMissing",
        "The server has no key to encrypt secrets. SECRET_BOX_KEYS and SECRET_BOX_ACTIVE_KEY_ID must be set.",
      ),
    );
  }
}
/** Whether the server can keep secrets; the page says so before anybody types one. */
export function secretsReady(): boolean {
  try {
    box();
    return true;
  } catch {
    return false;
  }
}
/** A sealed secret opens only in the organization and connection it was stored for. */
const place = (organizationId: string, id: string) => ({
  organizationId,
  purpose: `connection:${id}`,
});

async function managed<T>(ctx: OrgContext, work: (tx: Transaction) => Promise<T>): Promise<T> {
  await requireFunctionAdmin(ctx);
  try {
    return await withOrg(ctx, work);
  } catch (error) {
    if (pgCode(error) === "23505") throw new ValidationError({ apiName: ["taken"] });
    throw error;
  }
}

export function listConnections(ctx: OrgContext): Promise<Connection[]> {
  return managed(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT ${COLUMNS} FROM connections
        WHERE organization_id = ${ctx.orgId} ORDER BY created_at, id`),
    ).map(connectionRow),
  );
}

export async function createConnection(ctx: OrgContext, raw: unknown): Promise<Connection> {
  const input = parseInput(connectionInputSchema, raw);
  if (input.kind !== "none" && !input.secret) throw new ValidationError({ secret: ["required"] });
  return managed(ctx, async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`connections:${ctx.orgId}`}, 0))`,
    );
    const [count] = rowsOf(
      await tx.execute(
        sql`SELECT count(*)::int AS count FROM connections WHERE organization_id = ${ctx.orgId}`,
      ),
    );
    if (Number(count?.count) >= CONNECTION_LIMITS.connections)
      throw new ConflictError(
        errorText(
          "connectionLimit",
          `You can keep ${CONNECTION_LIMITS.connections} connections at most.`,
          { max: CONNECTION_LIMITS.connections },
        ),
      );
    const id = randomUUID();
    const sealed = input.kind === "none" ? null : box().seal(input.secret, place(ctx.orgId, id));
    const [row] = rowsOf(
      await tx.execute(sql`INSERT INTO connections (organization_id, id, name, api_name,
          description, kind, hosts, placement, key_name, user_name, secret, is_active, created_by,
          updated_by)
        VALUES (${ctx.orgId}, ${id}, ${input.name}, ${input.apiName}, ${input.description},
          ${input.kind}, ${sql.param(input.hosts)}, ${details(input).placement},
          ${details(input).keyName}, ${details(input).userName}, ${sealed}, ${input.active},
          ${ctx.userId}, ${ctx.userId}) RETURNING ${COLUMNS}`),
    );
    return connectionRow(row as Row);
  });
}

/** Only what the kind uses is kept. */
const details = (input: ReturnType<typeof connectionInputSchema.parse>) => ({
  placement: input.kind === "api_key" ? input.placement : null,
  keyName: input.kind === "api_key" ? input.keyName : null,
  userName: input.kind === "basic" ? input.userName : null,
});

export async function updateConnection(
  ctx: OrgContext,
  id: string,
  raw: unknown,
  revision: number,
): Promise<Connection> {
  const input = parseInput(connectionInputSchema, raw);
  return managed(ctx, async (tx) => {
    const [found] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`SELECT ${COLUMNS} FROM connections
            WHERE organization_id = ${ctx.orgId} AND id = ${id} FOR UPDATE`),
        )
      : [];
    if (!found) throw notFound();
    const current = connectionRow(found);
    if (current.revision !== revision) throw stale();
    // Whoever may edit a connection must not get its key by sending it to a host of their own.
    const newHost = input.hosts.some((host) => !current.hosts.includes(host));
    if (input.kind !== "none" && !input.secret && (newHost || input.kind !== current.kind))
      throw new ValidationError({ secret: ["reenter"] });
    const sealed =
      input.kind === "none"
        ? sql`NULL`
        : input.secret
          ? sql`${box().seal(input.secret, place(ctx.orgId, id))}`
          : sql`secret`;
    const { placement, keyName, userName } = details(input);
    const [row] = rowsOf(
      await tx.execute(sql`UPDATE connections SET name = ${input.name},
          api_name = ${input.apiName}, description = ${input.description}, kind = ${input.kind},
          hosts = ${sql.param(input.hosts)}, placement = ${placement}, key_name = ${keyName},
          user_name = ${userName}, secret = ${sealed}, is_active = ${input.active},
          revision = revision + 1, updated_by = ${ctx.userId}, updated_at = now()
        WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING ${COLUMNS}`),
    );
    return connectionRow(row as Row);
  });
}

export function deleteConnection(
  ctx: OrgContext,
  id: string,
): Promise<{ id: string; name: string }> {
  return managed(ctx, async (tx) => {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(sql`DELETE FROM connections WHERE organization_id = ${ctx.orgId}
            AND id = ${id} RETURNING id, name`),
        )
      : [];
    if (!row) throw notFound();
    return { id: String(row.id), name: String(row.name) };
  });
}

/**
 * A request through a connection, for the code of a function or a test on the page. The person need
 * not be an administrator: an administrator wrote both the code and the connection.
 */
export async function callConnection(
  ctx: OrgContext,
  raw: unknown,
  { network = internet, milliseconds }: { network?: Network; milliseconds?: number } = {},
): Promise<OutsideAnswer> {
  const parsed = outsideRequestSchema.safeParse(raw);
  if (!parsed.success)
    throw new ValidationError(
      {},
      errorText(
        "connectionRequest",
        `The request cannot be read at "${parsed.error.issues[0]?.path.join(".") ?? ""}".`,
        { place: parsed.error.issues[0]?.path.join(".") ?? "" },
      ),
    );
  // In front of everything else: a sandbox never opens a secret or an address.
  await assertNotSandbox(ctx.orgId);
  const [row] = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(sql`SELECT ${COLUMNS}, secret FROM connections
        WHERE organization_id = ${ctx.orgId} AND lower(api_name) = lower(${parsed.data.connection})`),
    ),
  );
  if (!row) throw notFound();
  const { id, active, ...access } = connectionRow(row);
  if (!active)
    throw new ConflictError(errorText("connectionOff", "The connection is switched off."));
  let secret = "";
  if (row.secret !== null)
    try {
      secret = box().open(String(row.secret), place(ctx.orgId, id));
    } catch (error) {
      if (error instanceof ConflictError) throw error;
      throw new ConflictError(
        errorText(
          "secretUnreadable",
          "The secret of the connection cannot be read any more. Enter it again.",
        ),
      );
    }
  const note = (status: number | null) =>
    withOrg(ctx, (tx) =>
      tx.execute(sql`UPDATE connections SET last_used_at = now(), last_status = ${status}
        WHERE organization_id = ${ctx.orgId} AND id = ${id}`),
    );
  try {
    const answer = await requestOutside({ ...access, secret }, parsed.data, {
      network,
      ...(milliseconds ? { milliseconds } : {}),
    });
    await note(answer.status);
    return answer;
  } catch (error) {
    await note(null);
    throw error;
  }
}

/** Functions that name it: a warning before it is renamed or deleted. */
export function connectionUses(ctx: OrgContext, id: string): Promise<NamedBy[]> {
  return managed(ctx, async (tx) => {
    const [row] = isUuid(id)
      ? rowsOf(
          await tx.execute(
            sql`SELECT api_name FROM connections WHERE organization_id = ${ctx.orgId} AND id = ${id}`,
          ),
        )
      : [];
    if (!row) throw notFound();
    return namedBy(tx, sql`${functionsNaming(ctx.orgId, String(row.api_name))} ORDER BY name`);
  });
}
