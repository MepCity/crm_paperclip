import { catalogueNameOf, isCatalogueModule } from "../access/catalogue";
import type { SharingLevel } from "../access/types";
import type { ModuleApiName, RecordId } from "./contract";

/** Whom a record can be shared with one by one. */
export const SHARE_KINDS = ["user", "role", "group"] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];
/** How many of each kind one record can be shared with. */
export const SHARE_LIMITS: Readonly<Record<ShareKind, number>> = { user: 10, role: 5, group: 5 };
export const SHARE_LEVELS = [
  "read_write_delete",
  "read_write",
  "read",
] as const satisfies readonly SharingLevel[];

export interface ShareMember {
  kind: ShareKind;
  id: string;
  level: SharingLevel;
  /** Also opens the related records that the person who shares can open. */
  related: boolean;
}

/** One line of a stored share: who gave what to whom. */
export type ShareEntry = { by: string; at: string } & (
  | ShareMember
  /** The one line of a public share: every member of the organization. */
  | { kind: "everyone"; id: ""; level: SharingLevel; related: false }
);

/** What a record is shared with, stored beside the record under `<module>/<id>`. */
export interface RecordShare {
  /** Changes with every change, so that nobody writes over what they have not seen. */
  revision: string;
  type: "private" | "public";
  entries: readonly ShareEntry[];
}

/** Everything the record is to be shared with from now on; what is left out is taken back. */
export type RecordShareInput = { revision: string | null } & (
  | { type: "private"; members: readonly ShareMember[] }
  | { type: "public"; level: SharingLevel }
);

/** Why a member cannot share a record. */
export type ShareRefusal =
  /** The module has no sharing of single records. */
  | "module"
  /** Everybody may already change the records of the module. */
  | "open"
  | "permission"
  /** Full access of one's own is needed; what somebody shared is not passed on. */
  | "level";

export interface RecordShareInfo {
  /** Null for a record that is not shared. */
  type: RecordShare["type"] | null;
  /** The reader may change the record only because it is shared, so its owner stays. */
  ownerFixed: boolean;
  /** Null when the reader may share the record. */
  refusal: ShareRefusal | null;
  /** With whom; only for those who may share. */
  share: RecordShare | null;
}

export interface RecordSharingService {
  info(module: ModuleApiName, id: RecordId): Promise<RecordShareInfo>;
  /** Returns the share and the members who did not have the record shared with them before. */
  save(
    module: ModuleApiName,
    id: RecordId,
    input: RecordShareInput,
  ): Promise<{ share: RecordShare | null; added: ShareMember[] }>;
  /** Takes the record back from everybody. */
  revoke(module: ModuleApiName, id: RecordId): Promise<void>;
  /**
   * Ends what was shared with somebody who was removed from the organization, so that coming back
   * opens nothing again. For the system alone.
   */
  leave(userId: string): Promise<void>;
}

export const shareKey = (module: string, id: string): string => `${module}/${id}`;

const ACTIVITIES: ReadonlySet<string> = new Set(["Tasks", "Meetings", "Calls", "Appointments__s"]);
/** Activities are shared with the record they belong to, never one by one. */
export const isShareableModule = (module: string): boolean =>
  isCatalogueModule(catalogueNameOf(module)) && !ACTIVITIES.has(catalogueNameOf(module));

/** Modules with the two lists below: also the activities that come with a shared record. */
export const hasShareViews = (module: string): boolean =>
  isShareableModule(module) || ["Tasks", "Meetings", "Calls"].includes(catalogueNameOf(module));

/** The two ready lists of a module with shared records. */
export const SHARE_VIEWS = { "shared-by-me": "Shared by Me", "shared-to-me": "Shared to Me" };
export type ShareView = keyof typeof SHARE_VIEWS;
const VIEW_ID = /^(shared-(?:by|to)-me)-[a-z0-9_-]+$/;
export const shareViewId = (view: ShareView, module: string): string =>
  `${view}-${module.toLowerCase()}`;
export const shareViewOf = (id: string): ShareView | undefined =>
  VIEW_ID.exec(id)?.[1] as ShareView | undefined;
