import { sql } from "drizzle-orm";
import { z } from "zod";
import { type AccessSnapshot, can, getAccessSnapshot } from "../access";
import { errorText, ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { withOrg } from "../tenancy";
import type { OrgContext, Transaction } from "../tenancy/types";
import {
  ADDRESS_ENCODINGS,
  type AddressEncoding,
  type AddressField,
  type AddressProblem,
  addressFields,
  addressProblem,
  buildAddress,
  MAX_ADDRESS_TEMPLATE,
  MAX_OPENED_ADDRESS,
  tidyAddress,
} from "./address";
import { addressEncoder } from "./encode";

/** What the CRM around it knows about modules and records. */
export interface ActionSource {
  /** API names of the fields an address of this module may use. */
  fields(ctx: OrgContext, module: string): Promise<ReadonlySet<string>>;
  /**
   * The texts of the used fields for each record, as far as `ctx` may read them; what is hidden
   * is left out. Refuses a record the reader may not open.
   */
  values(
    ctx: OrgContext,
    module: string,
    target: ActionTarget,
    used: ReadonlySet<string>,
  ): Promise<readonly ReadonlyMap<string, string>[]>;
}
/** Stored records, or the values of a form that may belong to a stored record. */
export type ActionTarget =
  | { recordIds: readonly string[] }
  | { recordId: string | null; form: Readonly<Record<string, unknown>> };

export const denied = () => new ForbiddenError(undefined, "permission_denied");

/** Settings of links and buttons need the same permission as the fields of the module. */
export async function assertCustomizer(ctx: OrgContext): Promise<void> {
  const access = await getAccessSnapshot(ctx);
  if (access.profileKind !== "administrator" && !access.permissions.admin.moduleCustomization)
    throw denied();
}

/** The reader, who must be allowed to see the module at all. */
export async function moduleReader(ctx: OrgContext, module: string): Promise<AccessSnapshot> {
  const access = await getAccessSnapshot(ctx);
  // The profile knows the meetings module by its menu name.
  if (!can(access, module === "Events" ? "Meetings" : module, "view")) throw denied();
  return access;
}

const PROBLEMS: Record<AddressProblem, string> = {
  Scheme: "The address must start with http://, https://, mailto: or tel:.",
  Host: "A field may not complete the name of the website. Write the website out, or use one field for all of it.",
  Invalid: "This is not a valid address.",
  Empty: "This record has no value for the address.",
  Value: "The value of this record does not fit into the address.",
  Single: "The selected records lead to different addresses. Select one of them.",
  Long: "The address is longer than {max} characters.",
};
export const problemText = (problem: AddressProblem) =>
  errorText(
    `address${problem}`,
    PROBLEMS[problem].replace("{max}", String(MAX_OPENED_ADDRESS)),
    problem === "Long" ? { max: MAX_OPENED_ADDRESS } : undefined,
  );

export const encodingInput = z.enum(ADDRESS_ENCODINGS);
export const profilesInput = z.array(z.uuid()).min(1).max(200);
export const addressInput = z
  .string()
  .max(MAX_ADDRESS_TEMPLATE)
  .transform(tidyAddress)
  .pipe(z.string().min(1).max(MAX_ADDRESS_TEMPLATE));

/** Refuses an address that could not be opened safely or that names unknown fields. */
export async function checkAddress(
  source: ActionSource,
  ctx: OrgContext,
  module: string,
  url: string,
): Promise<void> {
  const problem = addressProblem(url);
  if (problem) throw new ValidationError({ url: [problemText(problem)] });
  const known = await source.fields(ctx, module);
  const unknown = addressFields(url).filter(
    (used) => used.module !== module || !known.has(used.field),
  );
  if (unknown.length) {
    const names = [...new Set(unknown.map((used) => `${used.module}.${used.field}`))].join(", ");
    throw new ValidationError({
      url: [errorText("addressField", `Unknown field: ${names}`, { names })],
    });
  }
}

/** The address for this reader and these records, checked once more. */
export async function resolveAddress(
  source: ActionSource,
  ctx: OrgContext,
  module: string,
  { url, encoding }: { url: string; encoding: AddressEncoding },
  target: ActionTarget | null,
): Promise<string> {
  const used = new Set(addressFields(url).map(({ field }) => field));
  // Also without fields: whoever opens a link of a record may open the record.
  const rows = target ? await source.values(ctx, module, target, used) : [];
  const texts = (field: AddressField) =>
    rows.map((row) => (field.module === module ? (row.get(field.field) ?? "") : ""));
  const { address, problem } = buildAddress(url, texts, addressEncoder(encoding));
  if (address === null) {
    const text = problemText(problem);
    throw new ValidationError({ url: [text] }, text);
  }
  return address;
}

/** The profiles a link or button can be given to, for people who may set them up. */
export async function actionProfiles(ctx: OrgContext): Promise<{ id: string; name: string }[]> {
  await assertCustomizer(ctx);
  return withOrg(ctx, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT id, name FROM access_profiles WHERE organization_id = ${ctx.orgId}
      ORDER BY created_at, id`);
    return rows.map((row) => ({ id: String(row.id), name: String(row.name) }));
  });
}

/** Only profiles of this organization can be chosen. */
export async function checkProfiles(tx: Transaction, orgId: string, ids: readonly string[]) {
  const { rows } = await tx.execute(
    sql`SELECT id FROM access_profiles WHERE organization_id = ${orgId}`,
  );
  const known = new Set(rows.map((row) => String(row.id)));
  if (ids.some((id) => !known.has(id)))
    throw new ValidationError({
      profileIds: [errorText("actionProfile", "This profile does not exist any more.")],
    });
}

/** One writer per module at a time, so that the limit holds. */
export const lockModule = (tx: Transaction, table: string, orgId: string, module: string) =>
  tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${table}:${orgId}:${module}`}, 0))`,
  );

export const uuidArray = (ids: readonly string[]) =>
  sql`ARRAY[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )}]::uuid[]`;

export const isUnique = (error: unknown) => {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
};
export const missing = () => new NotFoundError();
export const nameTaken = () =>
  new ValidationError({
    name: [errorText("actionName", "This name is already used in this module.")],
  });
export const stale = () =>
  errorText("actionStale", "Somebody else has changed this in the meantime. Reload the page.");

export interface ActionStamp {
  updatedBy: string;
  updatedAt: string;
}
export const stampOf = (row: Record<string, unknown>): ActionStamp => ({
  updatedBy: String(row.updated_by),
  updatedAt: new Date(row.updated_at as string).toISOString(),
});
/** Driver arrays of unregistered types arrive as text. */
export const listOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map(String)
    : String(value ?? "")
        .replace(/^\{|\}$/g, "")
        .split(",")
        .filter(Boolean);
