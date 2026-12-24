import { z } from "zod";

/**
 * Rights inside a team module (ADR 0046). Client-safe. The module's own profile decides there;
 * what somebody's profile in the organization says about the module counts for nothing.
 */
export const TEAM_PROFILES = [
  "administrator",
  "manager",
  "member",
  "participant",
  "requester",
] as const;
export type TeamProfile = (typeof TEAM_PROFILES)[number];

export const TEAM_LIMITS = { users: 2000, administrators: 5 } as const;

/** Of records; looking at them is what makes a profile one, so it is no choice. */
export const TEAM_RECORD_ACTIONS = [
  "create",
  "edit",
  "delete",
  "import",
  "export",
  "massUpdate",
  "massDelete",
  "changeOwner",
  "findAndMerge",
  "printView",
  "sendEmail",
  "lock",
] as const;
/** Of what hangs on a record; off for everybody until it is switched on. */
export const TEAM_CHILD_ACTIONS = [
  "notesView",
  "notesCreate",
  "notesEdit",
  "notesDelete",
  "attachmentsView",
  "attachmentsCreate",
  "attachmentsDelete",
] as const;
export const TEAM_ACTIONS = [...TEAM_RECORD_ACTIONS, ...TEAM_CHILD_ACTIONS] as const;
export type TeamAction = (typeof TEAM_ACTIONS)[number];
export type TeamChildAction = (typeof TEAM_CHILD_ACTIONS)[number];

/** Profiles that open the module itself. A requester only has "My requests". */
export const opensModule = (profile: TeamProfile | null): boolean =>
  profile !== null && profile !== "requester";

/** What can be switched for a profile: administrators keep every right over the records. */
export const switchableActions = (profile: TeamProfile): readonly TeamAction[] =>
  profile === "administrator"
    ? TEAM_CHILD_ACTIONS
    : profile === "requester"
      ? ["create"]
      : TEAM_ACTIONS;

export type TeamFieldAccess = "read_only" | "hidden";
export interface TeamProfileSettings {
  actions: readonly TeamAction[];
  /** Fields that are not freely readable and writable. */
  fields: Readonly<Record<string, TeamFieldAccess>>;
}
export type TeamProfiles = Readonly<Record<TeamProfile, TeamProfileSettings>>;

const START: Record<TeamProfile, readonly TeamAction[]> = {
  administrator: TEAM_RECORD_ACTIONS,
  manager: TEAM_RECORD_ACTIONS,
  member: [
    "create",
    "edit",
    "delete",
    "import",
    "export",
    "massUpdate",
    "massDelete",
    "printView",
    "sendEmail",
  ],
  participant: ["create", "edit", "delete", "printView", "sendEmail"],
  requester: ["create"],
};
export const startProfiles = (): TeamProfiles =>
  Object.fromEntries(
    TEAM_PROFILES.map((profile) => [profile, { actions: [...START[profile]], fields: {} }]),
  ) as unknown as TeamProfiles;

/** Each of these needs the one it is mapped to. */
const NEEDS: Partial<Record<TeamAction, TeamAction>> = {
  import: "create",
  massUpdate: "edit",
  changeOwner: "edit",
  findAndMerge: "edit",
  lock: "edit",
  massDelete: "delete",
  notesCreate: "notesView",
  notesEdit: "notesView",
  notesDelete: "notesView",
  attachmentsCreate: "attachmentsView",
  attachmentsDelete: "attachmentsView",
};
export const neededAction = (action: TeamAction): TeamAction | undefined => NEEDS[action];

/** The actions a profile really has: its fixed ones, the chosen ones, none without its basis. */
export function settledActions(
  profile: TeamProfile,
  chosen: readonly TeamAction[],
): readonly TeamAction[] {
  const free = new Set(switchableActions(profile));
  const wanted = new Set<TeamAction>([
    ...START[profile].filter((action) => !free.has(action)),
    ...chosen.filter((action) => free.has(action)),
  ]);
  return TEAM_ACTIONS.filter((action) => {
    const needs = NEEDS[action];
    return wanted.has(action) && (!needs || wanted.has(needs));
  });
}

const fieldName = z.string().min(1).max(120);
export const teamProfileSettingsSchema = z.strictObject({
  actions: z.array(z.enum(TEAM_ACTIONS)).max(TEAM_ACTIONS.length),
  fields: z.record(fieldName, z.enum(["read_only", "hidden"])),
});

/** What is stored, whatever a former version of the application wrote. */
export function readTeamProfiles(stored: unknown): TeamProfiles {
  const all = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  return Object.fromEntries(
    TEAM_PROFILES.map((profile) => {
      const own = teamProfileSettingsSchema.safeParse(all[profile]);
      // Something unreadable gives nothing instead of the rights a new module starts with.
      const settings = own.success ? own.data : { actions: [], fields: {} };
      return [
        profile,
        {
          actions: settledActions(profile, settings.actions),
          fields: profile === "administrator" ? {} : settings.fields,
        },
      ];
    }),
  ) as unknown as TeamProfiles;
}

/** What one person may do in a team module. */
export interface TeamModuleAccess {
  /** Null for somebody outside it, or outside its teamspace. */
  profile: TeamProfile | null;
  actions: ReadonlySet<TeamAction>;
  teamspaceId: string;
  /** Set while "My requests" reads: only what the person made themselves exists then. */
  requests?: true;
}
