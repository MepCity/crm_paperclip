import type { OrgContext } from "../tenancy/types";
import { RESTRICTED_NAME } from "./restricted";

/**
 * What a link to a record the reader cannot open is called, in the language of the reader. It is
 * settled where the name is hidden, so every list, board, export and timeline shows the same. The
 * application installs it once per process.
 */
export type RestrictedName = (ctx: OrgContext) => Promise<string>;

const key = Symbol.for("mepcity.records.restricted-name");
const runtime = globalThis as { [key]?: RestrictedName };

export function installRestrictedName(name: RestrictedName | undefined): void {
  runtime[key] = name;
}

/** English in plain memory, where people have no language. */
export const restrictedName: RestrictedName = async (ctx) =>
  (await runtime[key]?.(ctx)) ?? RESTRICTED_NAME;
