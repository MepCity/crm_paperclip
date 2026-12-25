import { z } from "zod";
import { criteriaSchema } from "../automation/model";

/** Territory management (ADR 0040). Client-safe. */
export const TERRITORY_FIELD = "Territories";
export const TERRITORY_FIELD_ID = `system:${TERRITORY_FIELD}`;
/** Its name in a module where the organization has a field of its own called like it. */
export const OWN_TERRITORY_FIELD = `${TERRITORY_FIELD}__s`;
/** What the field is called among these; undefined while the module has none. */
export const territoryFieldIn = (
  fields: readonly { apiName: string; custom?: boolean }[],
): string | undefined =>
  [OWN_TERRITORY_FIELD, TERRITORY_FIELD].find((name) =>
    fields.some(({ apiName, custom }) => apiName === name && !custom),
  );
/** What it is called in a record that was read. */
export const territoryFieldOf = (fields: Readonly<Record<string, unknown>>): string =>
  Object.hasOwn(fields, OWN_TERRITORY_FIELD) ? OWN_TERRITORY_FIELD : TERRITORY_FIELD;
export const TERRITORY_MODULES = ["Accounts", "Leads", "Contacts", "Deals"] as const;
export type TerritoryModule = (typeof TERRITORY_MODULES)[number];
export const isTerritoryModule = (module: string): module is TerritoryModule =>
  TERRITORY_MODULES.some((name) => name === module);
/** Contacts have no rules: they follow their account. */
export const TERRITORY_RULE_MODULES = ["Accounts", "Leads", "Deals"] as const;
export type TerritoryRuleModule = (typeof TERRITORY_RULE_MODULES)[number];

export const TERRITORY_LIMITS = {
  territories: 500,
  members: 1_000,
  name: 100,
  description: 500,
} as const;
/** How many territories one record can be in. */
export const territoryLimit = (module: string) => (module === "Deals" ? 1 : 10);

export const TERRITORY_PERMISSIONS = ["read", "read_write_delete"] as const;
export type TerritoryPermission = (typeof TERRITORY_PERMISSIONS)[number];

const id = z.uuid();
export const territorySchema = z.strictObject({
  name: z.string().trim().min(1).max(TERRITORY_LIMITS.name),
  description: z.string().trim().max(TERRITORY_LIMITS.description).default(""),
  parentId: id.nullable(),
  managerId: id.nullable(),
  memberIds: z.array(id).max(TERRITORY_LIMITS.members),
  /** The same for everybody in the territory. */
  permission: z.enum(TERRITORY_PERMISSIONS),
  rules: z.strictObject({
    Accounts: criteriaSchema.nullable(),
    Leads: criteriaSchema.nullable(),
    Deals: criteriaSchema.nullable(),
  }),
});
export type TerritoryInput = z.infer<typeof territorySchema>;

export interface Territory extends TerritoryInput {
  id: string;
  /** The revision of the rules that last touched this territory or the path to it. */
  changedAt: number;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface TerritorySettings {
  active: boolean;
  /** What the first territories were made from; never changes afterwards. */
  basis: "scratch" | "roles";
  /** Whether these modules have rules of their own instead of following the account. */
  leadRules: boolean;
  dealRules: boolean;
  /** Counts every change that can give a record other territories. */
  rulesRevision: number;
  leadsChangedAt: number;
  dealsChangedAt: number;
  /** Names of deleted territories, for the history of the records that leave them. */
  former: Readonly<Record<string, string>>;
  /** The organization's zone, in which the rules read days. Older settings carry none. */
  timeZone?: string;
}
export type TerritorySwitches = Pick<TerritorySettings, "leadRules" | "dealRules">;

/** The rules running over the stored records, and the revision every record is known to fit. */
export interface TerritoryRun {
  id: string;
  rulesRevision: number;
  startedBy: string;
  startedAt: string;
  done: number;
  total: number;
  finishedAt: string | null;
  settled: number;
}

export type TerritoryNode = Pick<Territory, "id" | "parentId">;

export const childrenOf = <Node extends TerritoryNode>(nodes: Iterable<Node>) => {
  const children = new Map<string | null, Node[]>();
  for (const node of nodes) {
    const siblings = children.get(node.parentId);
    if (siblings) siblings.push(node);
    else children.set(node.parentId, [node]);
  }
  return children;
};

/** The territory itself and everything below it. */
export function territoryBranch(nodes: Iterable<TerritoryNode>, root: string): Set<string> {
  const children = childrenOf(nodes);
  const found = new Set([root]);
  for (const id of found) for (const child of children.get(id) ?? []) found.add(child.id);
  return found;
}

/** The nearest territories above, the closest first. */
export function territoriesAbove<Node extends TerritoryNode>(
  nodes: ReadonlyMap<string, Node>,
  id: string,
): Node[] {
  const above: Node[] = [];
  const seen = new Set([id]);
  let parent = nodes.get(id)?.parentId ?? null;
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    const node = nodes.get(parent);
    if (!node) break;
    above.push(node);
    parent = node.parentId;
  }
  return above;
}

/** Who runs a territory: its manager, or without one the nearest manager above it. */
export function actingManager(
  nodes: ReadonlyMap<string, TerritoryNode & Pick<Territory, "managerId">>,
  id: string,
  isMember: (userId: string) => boolean = () => true,
): string | null {
  const own = nodes.get(id);
  if (!own) return null;
  for (const { managerId } of [own, ...territoriesAbove(nodes, id)])
    if (managerId && isMember(managerId)) return managerId;
  return null;
}

/** In reading order of the tree, with the depth of each one. */
export function territoryTree<Node extends TerritoryNode>(
  nodes: Iterable<Node>,
): { node: Node; depth: number }[] {
  const children = childrenOf(nodes);
  const rows: { node: Node; depth: number }[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const node of children.get(parent) ?? []) {
      rows.push({ node, depth });
      add(node.id, depth + 1);
    }
  };
  add(null, 0);
  return rows;
}

/** One territory of a record, for the record page. */
export interface RecordTerritory {
  id: string;
  name: string;
  assigned: "automatically" | "manually";
  assignedBy: string | null;
  assignedAt: string | null;
  /** Whether this reader may take the record out of it. */
  removable: boolean;
}
export interface RecordTerritories {
  assigned: readonly RecordTerritory[];
  /** What this reader may still add; empty when the record cannot be changed. */
  choices: readonly { id: string; name: string; depth: number }[];
  limit: number;
}
/** A territory in the order of the hierarchy, for the lists of a module. */
export interface TerritoryChoice {
  id: string;
  name: string;
  depth: number;
  /** Whether this reader may give it to records by hand. */
  assignable: boolean;
}
export interface TerritoryChange {
  add?: readonly string[];
  remove?: readonly string[];
}
export interface RecordTerritoryService {
  /** Null while territories are off, in other modules, and for a reader who may not see the field. */
  of(module: string, id: string): Promise<RecordTerritories | null>;
  /** Every territory; none while they are off and for a reader who may not see the field. */
  choices(module: string): Promise<readonly TerritoryChoice[]>;
  /** Puts records in territories by hand, or takes them out; all of them or none. */
  assign(module: string, ids: readonly string[], change: TerritoryChange): Promise<void>;
}
