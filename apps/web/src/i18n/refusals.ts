import type { Refusal } from "@crm/core/errors";
import type { MessageKey } from "./catalogs";

/** Why a definition or a view was refused, in the user's language; empty without a known reason. */
export function refusalText(
  t: (key: MessageKey, values?: Record<string, string>) => string,
  refusals: readonly Refusal[],
): string {
  return refusals.map(({ code, values }) => t(`common.refusals.${code}`, values)).join(" ");
}
