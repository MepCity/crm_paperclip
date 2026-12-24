import { sql } from "drizzle-orm";
import { rowsOf } from "../approvals/shared";
import type { Transaction } from "../tenancy/types";
import { containsText } from "../text";

/**
 * Deletes the notes that name an erased person. Nobody but its owner can read a note, so nobody
 * could be asked to correct it.
 */
export async function forgetInStickyNotes(
  tx: Transaction,
  orgId: string,
  /** Addresses, and names that are long enough to mean the person. */
  words: readonly string[],
): Promise<void> {
  if (!words.length) return;
  const notes = rowsOf(
    await tx.execute(sql`SELECT id, plain FROM sticky_notes
      WHERE organization_id = ${orgId} AND plain <> ''`),
  );
  const gone = notes.filter(({ plain }) => words.some((word) => containsText(String(plain), word)));
  if (gone.length)
    await tx.execute(sql`DELETE FROM sticky_notes WHERE organization_id = ${orgId}
      AND id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(gone.map(({ id }) => id))}::jsonb))`);
}
