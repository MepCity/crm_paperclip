import type { MessageKey } from "@/i18n/catalogs";

/** What a new organization is seeded with; anything else was written by someone and is kept. */
const SEEDED = {
  administrator: "Full access to every module and setting.",
  standard: "All permissions except administrative privileges.",
} as const;

export function profileDescription(
  profile: { kind: string; description?: string | null },
  t: (key: MessageKey) => string,
): string {
  const { kind, description } = profile;
  if (kind !== "administrator" && kind !== "standard") return description ?? "";
  return description === SEEDED[kind]
    ? t(`access.profiles.systemDescription.${kind}` as MessageKey)
    : (description ?? "");
}
