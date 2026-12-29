import type {
  ModuleApiName,
  ModuleRecordReference,
  RecordData,
  RecordId,
  SortSpec,
} from "./contract";

/**
 * Many-to-many relations between two modules. The holder is the record the relation belongs to:
 * changing its list needs edit access to the holder, while the item only has to be readable.
 */
export const RECORD_LINK_RELATIONS = [
  { holder: "Leads", item: "Products" },
  { holder: "Contacts", item: "Products" },
  { holder: "Accounts", item: "Products" },
  { holder: "Deals", item: "Products" },
  { holder: "Price_Books", item: "Products" },
] as const satisfies readonly { holder: ModuleApiName; item: ModuleApiName }[];

/**
 * Modules with the Connected Records list. Any two of their records can be connected by hand;
 * unlike a relation above, a connection means nothing more than that the two belong together.
 */
export const CONNECTED_MODULES = [
  "Leads",
  "Contacts",
  "Accounts",
  "Deals",
  "Campaigns",
  "Cases",
  "Solutions",
  "Products",
  "Quotes",
  "Sales_Orders",
  "Purchase_Orders",
  "Invoices",
  "Vendors",
] as const satisfies readonly ModuleApiName[];
export const isConnectedModule = (module: string): boolean =>
  (CONNECTED_MODULES as readonly string[]).includes(module);

/** A record that takes part in the same connected workflow. */
export interface WorkflowConnection extends ModuleRecordReference {
  workflow: string;
  connectedTime: string;
}
export interface ConnectedRecord {
  module: ModuleApiName;
  id: RecordId;
  name: string;
  /** Null when the reader may not see the owner. */
  ownerId: string | null;
  connectedTime: string;
  /** The workflow that connects the two; null for a connection made by hand. */
  workflow: string | null;
}
export interface ConnectedRecordPage extends Omit<RecordLinkPage, "records"> {
  records: readonly ConnectedRecord[];
}

export interface RecordLinkQuery {
  /** One-based page number. */
  page?: number;
  perPage?: number;
  search?: string;
  /** Without one, the order that the list has by itself. */
  sort?: SortSpec;
}
export interface RecordLinkPage {
  records: readonly RecordData[];
  total: number;
  page: number;
  perPage: number;
  moreRecords: boolean;
}

/**
 * The related list behind a relation, from either side. A record the caller cannot read is
 * missing: it is neither listed nor counted, and adding or removing it is a 404.
 */
export interface RecordLinkService {
  list(
    module: ModuleApiName,
    id: RecordId,
    related: ModuleApiName,
    query?: RecordLinkQuery,
  ): Promise<RecordLinkPage>;
  /** Links all of `relatedIds` or none; an existing link stays as it is. Returns the new ones. */
  add(
    module: ModuleApiName,
    id: RecordId,
    related: ModuleApiName,
    relatedIds: readonly RecordId[],
  ): Promise<number>;
  remove(
    module: ModuleApiName,
    id: RecordId,
    related: ModuleApiName,
    relatedIds: readonly RecordId[],
  ): Promise<void>;
  /**
   * The records connected to one, whatever their module, newest connection first. `also` adds
   * what other parts of the application connect; the same access rules hold for them.
   */
  connections(
    module: ModuleApiName,
    id: RecordId,
    query?: Omit<RecordLinkQuery, "search">,
    also?: readonly WorkflowConnection[],
  ): Promise<ConnectedRecordPage>;
  /** Needs edit access to the record whose list it is; the others only have to be readable. */
  connect(
    module: ModuleApiName,
    id: RecordId,
    others: readonly ModuleRecordReference[],
  ): Promise<number>;
  disconnect(module: ModuleApiName, id: RecordId, other: ModuleRecordReference): Promise<void>;
}

export function linkRelation(module: string, related: string) {
  return RECORD_LINK_RELATIONS.find(
    ({ holder, item }) =>
      (holder === module && item === related) || (holder === related && item === module),
  );
}
