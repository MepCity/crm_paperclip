import { sql } from "drizzle-orm";
import { accessApproverDirectory } from "../approvals/directory";
import { rowsOf } from "../approvals/shared";
import type { Transaction } from "../tenancy/types";
import type { AssignmentRecipient } from "./model";

/** Current members behind users, roles and groups, in the order given and each person once. */
export async function expandPeople(
  tx: Transaction,
  orgId: string,
  recipients: readonly AssignmentRecipient[],
): Promise<string[]> {
  const people = new Set<string>();
  for (const { kind, id } of recipients) {
    if (kind === "group") {
      const users = await accessApproverDirectory.groupMembers(tx, orgId, [id]);
      for (const user of [...users].sort()) people.add(user);
      continue;
    }
    const rows = rowsOf(
      await tx.execute(
        kind === "user"
          ? sql`SELECT user_id FROM memberships
              WHERE organization_id = ${orgId} AND user_id::text = ${id}`
          : sql`SELECT a.user_id FROM member_access a
              JOIN memberships m ON m.organization_id = a.organization_id AND m.user_id = a.user_id
              WHERE a.organization_id = ${orgId} AND a.role_id::text = ${id}
              ORDER BY a.user_id`,
      ),
    );
    for (const row of rows) people.add(String(row.user_id));
  }
  return [...people];
}

export async function peopleNames(
  tx: Transaction,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const rows = rowsOf(
    await tx.execute(sql`SELECT id, name FROM users WHERE id::text IN
      (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`),
  );
  return new Map(rows.map((row) => [String(row.id), String(row.name)]));
}
