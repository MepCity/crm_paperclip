import type { RecordData } from "../../contract";
import { AmountSum, type Decimal } from "../../decimal";
import type { FixtureModuleStore } from "../hooks";
import { changedKeys, indexedRows } from "../versioned-map";

type Modules = ReadonlyMap<string, FixtureModuleStore>;
type Rows = Map<string, RecordData>;
interface Line {
  Product_Name?: { id?: string } | null;
  Quantity?: number | null;
}
const DEMAND = "Qty_in_Demand";
/** An order asks for its products until it is delivered or cancelled (ADR 0022 §6). */
const OPEN: ReadonlySet<unknown> = new Set(["Created", "Approved"]);
const NONE: Rows = new Map();

/** The lines of an open order that name a product. */
function openLines({ fields }: RecordData): { id: string; quantity: number }[] {
  const lines = OPEN.has(fields.Status) ? fields.Ordered_Items : null;
  return ((Array.isArray(lines) ? lines : []) as readonly Line[]).flatMap((line) =>
    line.Product_Name?.id ? [{ id: line.Product_Name.id, quantity: line.Quantity ?? 0 }] : [],
  );
}
const wantedIds = (order: RecordData) => openLines(order).map(({ id }) => id);
/** Exact: only the stored demand is rounded, or a small change of one order would be missed. */
function wanted(orders: readonly (RecordData | undefined)[], product: string): Decimal {
  const sum = new AmountSum();
  for (const order of orders)
    for (const { id, quantity } of order ? openLines(order) : [])
      if (id === product) sum.add(quantity);
  return sum.total();
}

/**
 * Sets the demand of every product of which a commit asks for more or less, whichever way its
 * orders changed: to the sum over all open orders, which an index finds. A product in the recycle
 * bin gets its value too, so that it comes back with the right one.
 */
export function settleDemand(deps: {
  before: Modules;
  after: Modules;
  store(module: string): FixtureModuleStore;
  fork(rows: Rows): Rows;
  /** Left out by a change that is no edit: then the products keep the time of their last one. */
  stamp?: { Modified_By: string; Modified_Time: string };
}): void {
  const old = deps.before.get("Sales_Orders")?.records ?? NONE;
  const orders = deps.after.get("Sales_Orders")?.records ?? NONE;
  if (old === orders) return;
  const touched = new Set<string>();
  for (const key of changedKeys(old, orders) ?? new Set([...old.keys(), ...orders.keys()])) {
    const [was, now] = [old.get(key), orders.get(key)];
    if (was === now) continue;
    for (const id of new Set([was, now].flatMap((order) => (order ? wantedIds(order) : []))))
      if (wanted([was], id).compare(wanted([now], id)) !== 0) touched.add(id);
  }
  for (const id of touched) {
    const demand = wanted(indexedRows(orders, "demand", wantedIds, id), id).round(2);
    const { records, deletedRecords } = deps.after.get("Products") ?? { records: NONE };
    const live = records.get(id);
    const product = live ?? deletedRecords?.get(id);
    if (!product || Number(product.fields[DEMAND] ?? 0) === demand) continue;
    const fields = { ...product.fields, [DEMAND]: demand };
    const store = deps.store("Products");
    if (live) store.records.set(id, { ...product, fields: { ...fields, ...deps.stamp } });
    else if (store.deletedRecords) {
      if (store.deletedRecords === deps.before.get("Products")?.deletedRecords)
        store.deletedRecords = deps.fork(store.deletedRecords);
      store.deletedRecords.set(id, { ...product, fields });
    }
  }
}

/**
 * The same for a change that puts whole modules in the place of the ones before it instead of
 * going through the commit of a record write, such as another option for a removed one.
 */
export function settleReplacedDemand(
  before: Modules,
  after: Map<string, FixtureModuleStore>,
  fork: (rows: Rows) => Rows,
): void {
  settleDemand({
    ...{ before, after, fork },
    store(module) {
      const current = after.get(module) as FixtureModuleStore;
      if (current !== before.get(module)) return current;
      const own = { ...current, records: fork(current.records) };
      after.set(module, own);
      return own;
    },
  });
}
