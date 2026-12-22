/**
 * A lookup that points at a record the reader cannot see (ADR 0017 §4.5: hidden looks like
 * missing). Its id is replaced by an opaque token and its name by a neutral text. Writes
 * that send the token back keep the stored link. Safe to import from client code.
 */
export const RESTRICTED_PREFIX = "restricted:";
export const RESTRICTED_ID = `${RESTRICTED_PREFIX}hidden`;
export const RESTRICTED_NAME = "No access";

export const isRestrictedId = (id: unknown): boolean =>
  typeof id === "string" && id.startsWith(RESTRICTED_PREFIX);
