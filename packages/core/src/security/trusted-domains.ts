import { sql } from "drizzle-orm";
import { isAdmin, iso, isUuid, pgCode, rowsOf } from "../approvals/shared";
import { recordSettingChanges } from "../audit-log/record-settings";
import { type OutsideAnswer, outsideRequestSchema } from "../connections/model";
import { requestOutside } from "../connections/request";
import {
  ConflictError,
  errorText,
  ForbiddenError,
  NotFoundError,
  parseInput,
  ValidationError,
} from "../errors";
import { assertNotSandbox, type OrgContext, withOrg } from "../tenancy";
import type { Transaction } from "../tenancy/types";
import {
  parseDomain,
  TRUSTED_DOMAIN_LIMITS,
  type TrustedDomain,
  type TrustedDomainInput,
  trustedDomainInputSchema,
} from "./domain-model";

const trustedRequestSchema = outsideRequestSchema.omit({ connection: true });

const missing = () => new NotFoundError(errorText("trustedDomainNotFound", "Domain not found."));

async function assertAdministrator(tx: Transaction, ctx: OrgContext): Promise<void> {
  if (!(await isAdmin(tx, ctx)))
    throw new ForbiddenError(
      errorText(
        "trustedDomainAdministratorsOnly",
        "Only administrators can see and change trusted domains.",
      ),
    );
}

export async function listTrustedDomains(ctx: OrgContext): Promise<TrustedDomain[]> {
  return withOrg(ctx, async (tx) => {
    await assertAdministrator(tx, ctx);
    const rows = rowsOf(
      await tx.execute(sql`
        SELECT d.*, u.name AS updated_by_name FROM trusted_domains d
        LEFT JOIN users u ON u.id = d.updated_by
        WHERE d.organization_id = ${ctx.orgId} ORDER BY lower(d.name), d.id`),
    );
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      domain: String(row.domain),
      description: String(row.description),
      updatedAt: iso(row.updated_at),
      updatedByName: row.updated_by_name ? String(row.updated_by_name) : null,
    }));
  });
}

export async function saveTrustedDomain(
  ctx: OrgContext,
  id: string | null,
  input: TrustedDomainInput,
): Promise<void> {
  const { name, description, domain: typed } = parseInput(trustedDomainInputSchema, input);
  if (id !== null && !isUuid(id)) throw missing();
  const domain = parseDomain(typed) as string;
  await assertNotSandbox(ctx.orgId);
  try {
    await withOrg(ctx, async (tx) => {
      await assertAdministrator(tx, ctx);
      // One at a time, so that two new domains cannot pass the limit together.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`trusted_domains:${ctx.orgId}`}, 0))`,
      );
      const [saved] = rowsOf(
        await tx.execute(
          id
            ? sql`UPDATE trusted_domains SET name = ${name}, domain = ${domain},
                  description = ${description}, updated_at = now(), updated_by = ${ctx.userId}
                WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING id`
            : sql`INSERT INTO trusted_domains (organization_id, name, domain, description, updated_by)
                SELECT ${ctx.orgId}, ${name}, ${domain}, ${description}, ${ctx.userId}
                WHERE (SELECT count(*) FROM trusted_domains
                  WHERE organization_id = ${ctx.orgId}) < ${TRUSTED_DOMAIN_LIMITS.domains}
                RETURNING id`,
        ),
      );
      if (!saved && id) throw missing();
      if (!saved)
        throw new ConflictError(
          errorText("trustedDomainTooMany", "There can be at most {count} trusted domains.", {
            count: TRUSTED_DOMAIN_LIMITS.domains,
          }),
        );
      await recordSettingChanges(ctx, [
        {
          area: "trusted_domains",
          action: id ? "updated" : "created",
          targetId: String(saved.id),
          targetName: domain,
        },
      ]);
    });
  } catch (error) {
    if (pgCode(error) === "23505")
      throw new ConflictError(errorText("trustedDomainTaken", "This domain is already listed."));
    throw error;
  }
}

export async function deleteTrustedDomain(ctx: OrgContext, id: string): Promise<void> {
  if (!isUuid(id)) throw missing();
  await assertNotSandbox(ctx.orgId);
  await withOrg(ctx, async (tx) => {
    await assertAdministrator(tx, ctx);
    const [row] = rowsOf(
      await tx.execute(sql`DELETE FROM trusted_domains
        WHERE organization_id = ${ctx.orgId} AND id = ${id} RETURNING domain`),
    );
    if (!row) throw missing();
    await recordSettingChanges(ctx, [
      { area: "trusted_domains", action: "deleted", targetId: id, targetName: String(row.domain) },
    ]);
  });
}

const refused = (host: string) =>
  new ForbiddenError(
    errorText("trustedDomainRefused", `"${host}" is not a trusted domain.`, {
      host: host.slice(0, 100),
    }),
  );

/**
 * One request of a client script. Only https on its usual port, to exactly a listed host: a
 * subdomain can belong to somebody else and needs an entry of its own. Redirects and the address
 * behind the name are checked too, and nothing of the person or of this CRM goes along.
 */
export async function requestTrusted(
  ctx: OrgContext,
  raw: unknown,
  options?: Parameters<typeof requestOutside>[2],
): Promise<OutsideAnswer> {
  const parsed = trustedRequestSchema.safeParse(raw);
  if (!parsed.success)
    throw new ValidationError(
      {},
      errorText("connectionRequest", "The request cannot be read at {place}.", {
        place: parsed.error.issues[0]?.path.join(".") ?? "",
      }),
    );
  await assertNotSandbox(ctx.orgId);
  const hosts = await withOrg(ctx, async (tx) =>
    rowsOf(
      await tx.execute(
        sql`SELECT domain FROM trusted_domains WHERE organization_id = ${ctx.orgId}`,
      ),
    ).map((row) => String(row.domain)),
  );
  const host = URL.parse(parsed.data.url)?.hostname;
  if (host && !hosts.includes(host)) throw refused(host);
  return requestOutside(
    { kind: "none", hosts, placement: null, keyName: "", userName: "", secret: "" },
    { ...parsed.data, connection: "-" },
    options,
  );
}
