import { sql } from "drizzle-orm";
import type { Transaction } from "../tenancy/types";
import { consentState, type StoredConsent } from "./model";
import { note } from "./records";
import { readBases, readConsents } from "./standing";

const ofRecord = (subject: string) => subject.startsWith("record:");

/**
 * What two records of one person say about the processing of their data, put together: the
 * stricter answer wins. A refusal holds for the record that stays as well, and a basis that
 * forbids something is not hidden by one that allows it. A consent that was given with another
 * address stays with that address; one of a record without an address belongs to the record.
 * Told twice, it changes nothing more.
 */
export async function mergeStandings(
  tx: Transaction,
  { orgId, userId }: { orgId: string; userId: string },
  target: { module: string; id: string; subject: string },
  merged: { id: string; subject: string },
  now = new Date(),
): Promise<void> {
  const { module, id, subject } = target;
  const consents = await readConsents(tx, orgId, [subject, merged.subject]);
  const [own, theirs] = [consents.get(subject), consents.get(merged.subject)];
  if (theirs && merged.subject !== subject) {
    const refused = theirs.status === "refused" && own?.status !== "refused";
    if (refused || (!own && ofRecord(merged.subject)))
      await tx.execute(sql`INSERT INTO compliance_consents
          (organization_id, subject, status, expires_at, given_on, method, channels)
        SELECT organization_id, ${subject}, status, expires_at, given_on, method, channels
        FROM compliance_consents
        WHERE organization_id = ${orgId} AND subject = ${merged.subject}
        ON CONFLICT (organization_id, subject) DO UPDATE SET status = excluded.status,
          expires_at = excluded.expires_at, given_on = excluded.given_on,
          method = excluded.method, channels = excluded.channels, updated_at = now()`);
  }
  // The person may still answer a link that was made for the merged record.
  if (merged.subject !== subject) {
    await tx.execute(sql`UPDATE compliance_links SET subject = ${subject}
      WHERE organization_id = ${orgId} AND module = ${module} AND record_id = ${merged.id}
        AND subject = ${merged.subject} AND used_at IS NULL`);
    if (ofRecord(merged.subject))
      await tx.execute(sql`UPDATE compliance_history SET subject = ${subject}
        WHERE organization_id = ${orgId} AND subject = ${merged.subject}`);
  }

  const bases = await readBases(tx, orgId, module, [id, merged.id]);
  const [base, other] = [bases.get(id), bases.get(merged.id)];
  // Without a row of its own the record takes over the other one as it is.
  if (!base || !other) return;
  const asks = ({ basis }: { basis: string }, consent: StoredConsent | undefined) =>
    basis === "consent" && consentState(consent ?? null, now) !== "obtained";
  const takes =
    base.basis === "not_applicable"
      ? other.basis !== base.basis
      : asks(other, theirs) && base.basis !== "consent";
  const stops = other.stopped !== null && base.stopped === null;
  if (!takes && !stops) return;
  await tx.execute(sql`UPDATE compliance_records t SET
      basis = ${takes ? other.basis : base.basis}, note = ${takes ? other.note : base.note},
      stopped_at = coalesce(t.stopped_at, o.stopped_at),
      stopped_by = CASE WHEN t.stopped_at IS NULL THEN o.stopped_by ELSE t.stopped_by END,
      updated_by = ${userId}, updated_at = now()
    FROM compliance_records o
    WHERE t.organization_id = ${orgId} AND t.module = ${module} AND t.record_id = ${id}
      AND o.organization_id = t.organization_id AND o.module = t.module
      AND o.record_id = ${merged.id}`);
  if (takes)
    await note(
      tx,
      orgId,
      { module, id },
      "basis",
      { from: base.basis, to: other.basis, ...(other.note ? { note: other.note } : {}) },
      userId,
    );
}
