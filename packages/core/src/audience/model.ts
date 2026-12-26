import { z } from "zod";
import type { AccessSnapshot } from "../access/types";

/** Whom an administrator can give a home page or a teamspace to. Shared with the browser. */
export const AUDIENCE_KINDS = ["user", "group", "role", "profile"] as const;
export type AudienceKind = (typeof AUDIENCE_KINDS)[number];
export interface AudienceSubject {
  kind: AudienceKind;
  id: string;
}
export const audienceSchema = z
  .array(z.object({ kind: z.enum(AUDIENCE_KINDS), id: z.string().min(1).max(100) }))
  .max(500);

export interface AudienceChoice {
  id: string;
  name: string;
}
export type AudienceChoices = Readonly<Record<AudienceKind, readonly AudienceChoice[]>>;

/** Each subject once, in the order it was chosen. */
export function distinctSubjects<T extends { kind: string; id: string }>(
  subjects: readonly T[],
): T[] {
  const seen = new Set<string>();
  return subjects.filter(({ kind, id }) => {
    const key = `${kind} ${id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Whether the person is one of the chosen users or belongs to a chosen group, role or profile. */
export function isInAudience(
  {
    userId,
    roleId,
    profileId,
    groupIds,
  }: Pick<AccessSnapshot, "userId" | "roleId" | "profileId" | "groupIds">,
  subjects: readonly AudienceSubject[],
): boolean {
  return subjects.some(({ kind, id }) =>
    kind === "user"
      ? id === userId
      : kind === "role"
        ? id === roleId
        : kind === "profile"
          ? id === profileId
          : (groupIds?.has(id) ?? false),
  );
}
