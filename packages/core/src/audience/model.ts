import { z } from "zod";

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
export function distinctSubjects(subjects: readonly AudienceSubject[]): AudienceSubject[] {
  const seen = new Set<string>();
  return subjects.filter(({ kind, id }) => {
    const key = `${kind} ${id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
