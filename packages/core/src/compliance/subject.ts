import { createHmac } from "node:crypto";
import { derivePurposeKey } from "../webforms/tokens";

/**
 * Whom a consent belongs to. The address itself is not stored: the hash needs a key of the
 * application, so a copy of the database alone does not tell whether a person is in it.
 */
export function subjectOf(
  orgId: string,
  person: { module: string; id: string; email: string },
): string {
  return person.email
    ? addressSubject(orgId, person.email)
    : `record:${person.module}/${person.id}`;
}

export const addressSubject = (orgId: string, email: string): string =>
  `address:${createHmac("sha256", derivePurposeKey("compliance-subject"))
    .update(`${orgId}:${email.trim().toLowerCase()}`)
    .digest("base64url")}`;
