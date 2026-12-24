import { z } from "zod";
import { type AudienceSubject, audienceSchema } from "../audience/model";

/** Shared with the browser. The ready-made teamspace counts. */
export const TEAMSPACE_LIMITS = {
  teamspaces: 25,
  folders: 50,
  links: 300,
  name: 100,
  description: 500,
  icon: 2,
} as const;
export const DEFAULT_TEAMSPACE = "default";

/** Folders of the ready-made menu; without a name of their own they speak the reader's language. */
export const READY_FOLDERS = ["sales", "activities", "integrations"] as const;
export type ReadyFolder = (typeof READY_FOLDERS)[number];
export const isReadyFolder = (id: string): id is ReadyFolder =>
  READY_FOLDERS.some((name) => name === id);

/** The id of a menu entry: a built-in page, a module, or `web-tab:` with the id of a web tab. */
const link = z.string().regex(/^(?:[A-Za-z0-9_-]{1,100}|web-tab:[0-9a-f-]{36})$/);
const folder = z
  .object({
    kind: z.literal("folder"),
    id: z.string().min(1).max(100),
    name: z.string().trim().max(TEAMSPACE_LIMITS.name),
    links: z.array(link).max(TEAMSPACE_LIMITS.links),
  })
  .refine(({ id, name }) => name !== "" || isReadyFolder(id));
export const teamspaceItemsSchema = z
  .array(z.discriminatedUnion("kind", [z.object({ kind: z.literal("link"), id: link }), folder]))
  .max(TEAMSPACE_LIMITS.links + TEAMSPACE_LIMITS.folders);
export type TeamspaceItem = z.infer<typeof teamspaceItemsSchema>[number];
export type TeamspaceFolder = Extract<TeamspaceItem, { kind: "folder" }>;

export const linkIds = (items: readonly TeamspaceItem[]): string[] =>
  items.flatMap((item) => (item.kind === "link" ? [item.id] : item.links));

export const teamspaceInputSchema = z.object({
  /** Empty only for the ready-made teamspace, which then has its translated name. */
  name: z.string().trim().max(TEAMSPACE_LIMITS.name),
  description: z.string().trim().max(TEAMSPACE_LIMITS.description),
  /** One or two letters; empty takes them from the name. */
  icon: z.string().trim().max(TEAMSPACE_LIMITS.icon),
  items: teamspaceItemsSchema,
  /** Every entry that could be chosen from. Only the ready-made teamspace keeps it. */
  known: z.array(link).max(2000),
  adminUserId: z.string().min(1).max(100),
  everyone: z.boolean(),
  subjects: audienceSchema,
});
export type TeamspaceInput = z.infer<typeof teamspaceInputSchema>;

export interface Teamspace extends Omit<TeamspaceInput, "items" | "adminUserId"> {
  id: string;
  /** Null: the ready-made menu, which nobody has changed. */
  items: TeamspaceItem[] | null;
  adminUserId: string | null;
  subjects: AudienceSubject[];
  revision: number;
}

/** What the menu of one person needs. */
export type TeamspaceMenu = Pick<Teamspace, "id" | "name" | "icon" | "items" | "known"> & {
  canEdit: boolean;
};
export interface MyTeamspaces {
  spaces: readonly TeamspaceMenu[];
  current: string;
  /** The person took the introduction of Projects out of the menu (ADR 0059). */
  projectsHidden?: boolean;
}

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, TEAMSPACE_LIMITS.icon)
    .map((word) => [...word][0] ?? "")
    .join("")
    .toLocaleUpperCase("tr");
