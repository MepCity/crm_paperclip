import { english, type MessageKey } from "@/i18n/catalogs";

/** English labels stay on the items; screens show `labelKey` in the interface language. */
export const MEMBER_ROLES = [
  { id: "admin", label: english.access.members.roles.admin },
  { id: "member", label: english.access.members.roles.member },
] as const;

const ROLE_KEYS: Record<string, MessageKey> = {
  admin: "access.members.roles.admin",
  member: "access.members.roles.member",
};

export type MemberRole = (typeof MEMBER_ROLES)[number]["id"];

export function roleLabel(role: MemberRole): string {
  return MEMBER_ROLES.find((item) => item.id === role)?.label ?? role;
}

/** Translated membership role; unknown values stay verbatim. */
export function translatedRoleLabel(role: MemberRole, t: (key: MessageKey) => string): string {
  const key = ROLE_KEYS[role];
  return key ? t(key) : role;
}
