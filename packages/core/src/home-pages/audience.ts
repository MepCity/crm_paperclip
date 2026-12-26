import { z } from "zod";
import { loadTerritories } from "../access/store";
import type { AccessSnapshot } from "../access/types";
import { audienceChoices, distinctSubjects } from "../audience";
import { AUDIENCE_KINDS, isInAudience } from "../audience/model";
import { type OrgContext, withOrg } from "../tenancy";

export const EXTRA_HOME_AUDIENCES = ["territory", "subordinates"] as const;
export const homeAudienceSchema = z
  .array(
    z.object({
      kind: z.enum([...AUDIENCE_KINDS, ...EXTRA_HOME_AUDIENCES]),
      id: z.string().min(1).max(100),
    }),
  )
  .max(500);
export type HomeAudience = z.infer<typeof homeAudienceSchema>;
export type HomeAudienceChoices = Awaited<ReturnType<typeof homeAudienceChoices>>;

export async function homeAudienceChoices(ctx: OrgContext) {
  const [choices, territories] = await Promise.all([
    audienceChoices(ctx),
    withOrg(ctx, (tx) => loadTerritories(tx, ctx.orgId)),
  ]);
  return {
    ...choices,
    subordinates: choices.user,
    territory: territories.map(({ id, name }) => ({ id, name })),
  };
}

export function knownHomeSubjects(choices: HomeAudienceChoices, subjects: HomeAudience) {
  return distinctSubjects(subjects).filter(({ kind, id }) =>
    choices[kind].some((choice) => choice.id === id),
  );
}

export function isInHomeAudience(snapshot: AccessSnapshot, subjects: HomeAudience) {
  return subjects.some((subject) => {
    if (subject.kind === "territory") return snapshot.territoryIds?.has(subject.id) ?? false;
    if (subject.kind === "subordinates") return snapshot.isSubordinateOf?.(subject.id) ?? false;
    return isInAudience(snapshot, [{ kind: subject.kind, id: subject.id }]);
  });
}
