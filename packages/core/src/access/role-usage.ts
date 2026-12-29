import { type SQL, sql } from "drizzle-orm";
import { pendingInvitation } from "../tenancy";
import type { Transaction } from "../tenancy/types";

/**
 * Every column that names a role by a foreign key, with what else has to hold for it to be a use.
 * A test compares the list with the database. The members of a role are counted where they are
 * asked for.
 */
export const ROLE_COLUMNS: readonly {
  table: string;
  column: string;
  also?: () => SQL;
  /** Of a table of shares, which go with their role: the column that names what is shared. */
  shared?: string;
}[] = [
  { table: "access_roles", column: "parent_role_id" },
  {
    table: "invitations",
    column: "role_id",
    also: () => sql`EXISTS (SELECT 1 FROM invitations
      WHERE invitations.organization_id = one.organization_id AND invitations.id = one.id
        AND ${pendingInvitation(new Date())})`,
  },
  { table: "document_shares", column: "role_id", shared: "node_id" },
  { table: "email_template_shares", column: "role_id", shared: "template_id" },
  { table: "inventory_template_shares", column: "role_id", shared: "template_id" },
  { table: "macro_shares", column: "role_id", shared: "macro_id" },
];

/** Whether anything but its members still names the role of a query on `access_roles r`. */
export const roleReferenced = () => sql`(${sql.join(
  ROLE_COLUMNS.map(
    ({ table, column, also }) => sql`EXISTS (SELECT 1 FROM ${sql.identifier(table)} one
      WHERE one.organization_id = r.organization_id AND one.${sql.identifier(column)} = r.id
        ${also ? sql`AND ${also()}` : sql``})`,
  ),
  sql` OR `,
)}
        OR EXISTS (SELECT 1 FROM access_group_members g
          WHERE g.organization_id = r.organization_id AND g.member_id = r.id
            AND g.member_kind IN ('role', 'role_and_subordinates'))
        OR EXISTS (SELECT 1 FROM access_sharing_rules s
          WHERE s.organization_id = r.organization_id
            AND ((s.source_id = r.id AND s.source_kind <> 'group')
              OR (s.target_id = r.id AND s.target_kind <> 'group')))
        OR EXISTS (SELECT 1 FROM security_policies s
          WHERE s.organization_id = r.organization_id
            AND s.assignees @> jsonb_build_array(jsonb_build_object('id', r.id))))`;

/**
 * Shares with another role what is shared with this one; it keeps a share it has already. The
 * rows of the old role go with it.
 */
export async function copyRoleShares(tx: Transaction, orgId: string, from: string, to: string) {
  for (const { table, column, shared } of ROLE_COLUMNS)
    if (shared) {
      const [shares, role, what] = [table, column, shared].map((name) => sql.identifier(name));
      await tx.execute(sql`INSERT INTO ${shares}
        SELECT (jsonb_populate_record(s, jsonb_build_object('id', uuidv7(), ${column}::text, ${to}::text))).*
        FROM ${shares} s
        WHERE s.organization_id = ${orgId} AND s.${role} = ${from}
          AND NOT EXISTS (SELECT 1 FROM ${shares} other
            WHERE other.organization_id = ${orgId} AND other.${what} = s.${what}
              AND other.${role} = ${to})`);
    }
}
