import type { ModuleApiName, RecordData, RecordId } from "./contract";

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

export interface RecordLinkQuery {
  /** One-based page number. */
  page?: number;
  perPage?: number;
  search?: string;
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
}

export function linkRelation(module: string, related: string) {
  return RECORD_LINK_RELATIONS.find(
    ({ holder, item }) =>
      (holder === module && item === related) || (holder === related && item === module),
  );
}
