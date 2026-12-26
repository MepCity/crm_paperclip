import { Decimal } from "../decimal";
import { LINE_ITEM_DECIMALS, type LineItemInput } from "../line-items";
import {
  activeRules,
  type Conditions,
  type CpqContext,
  conditionsOf,
  documentChanged,
  type Fields,
  lineProduct,
  type StoredLine,
} from "./apply";
import {
  isCpqModule,
  type LineChange,
  type LineProductRule,
  type LineSuggestion,
  type ProductQuantity,
  type ProductRule,
  type RequiredProduct,
} from "./model";

/** What the configurator of an organization makes of the lines of one document. */
export interface Configured {
  items: LineItemInput[];
  /** For each line the place it was sent at; null for one that a rule added. */
  from: (number | null)[];
  changes: LineChange[];
  suggestions: LineSuggestion[];
  problems: LineProblem[];
}
export interface LineProblem {
  index: number;
  kind: "excluded" | "tooFew" | "tooMany";
  rule: string;
  product: string;
  other?: string;
  limit?: number;
}

/** The product as a new line takes it over; null when it cannot be sold any more. */
export type ProductDefaults = (id: string) => {
  name: string;
  unitPrice: number;
  description: string | null;
  taxes: readonly { name: string }[];
} | null;

/** How many units of a companion belong to `base` units of its product; 0 means none. */
export function companionQuantity(quantity: ProductQuantity, base: number): number {
  if (quantity.kind === "absolute") return quantity.value;
  const exact = Decimal.of(base).times(quantity.multiplier);
  if (quantity.rounding === "exact") return exact.round(LINE_ITEM_DECIMALS);
  const nearest = exact.round(0);
  const difference = exact.compare(nearest);
  if (quantity.rounding === "ceil") return difference > 0 ? nearest + 1 : nearest;
  return difference < 0 ? nearest - 1 : nearest;
}

interface Line {
  item: LineItemInput;
  from: number | null;
  mark: LineProductRule | null;
  /** New, or with another product or quantity than it was stored or copied with. */
  fresh: boolean;
}
const productOf = (line: Line) => line.item.Product_Name?.id ?? null;
const markOf = (row: StoredLine | undefined) =>
  (row?.Product_Rule ?? null) as LineProductRule | null;

/** Which stored or copied row each sent line repeats; every row is used once. */
function linesOf(
  items: readonly LineItemInput[],
  kept: (item: LineItemInput, index: number) => readonly StoredLine[],
): Line[] {
  const used = new Set<StoredLine>();
  const repeats = items.map((item, index) => {
    const product = item.Product_Name?.id;
    const rows = kept(item, index).filter((row) => !used.has(row) && lineProduct(row) === product);
    const row =
      rows.find((one) => one.Quantity === item.Quantity && one.List_Price === item.List_Price) ??
      rows.find((one) => one.Quantity === item.Quantity) ??
      rows[0];
    if (row) used.add(row);
    return row;
  });
  return items.map(({ Product_Rule: _hint, ...item }, index) => {
    const row = repeats[index];
    return {
      item,
      from: index,
      mark: markOf(row),
      fresh: !row || row.Quantity !== item.Quantity,
    };
  });
}

/**
 * Applies the product configurator to the lines of a document (ADR 0026 §4).
 *
 * A rule works on the first line of each of its products, and only when that line is new or
 * changed, or the document changed in something the rule asks about. So a saved document keeps
 * its lines when a rule changes. A copy repeats the lines of its source, so nothing is added twice.
 */
export function applyProductRules(
  sent: readonly LineItemInput[],
  options: {
    module: string;
    document: Fields;
    previous: Fields | undefined;
    /** Every row that was stored with the document or its source. */
    stored: readonly StoredLine[];
    kept: (item: LineItemInput, index: number) => readonly StoredLine[];
    context: CpqContext | undefined;
    products: Parameters<typeof conditionsOf>[2];
    defaults: ProductDefaults;
    places: number;
  },
): Configured {
  const { module, document, previous, stored, kept, context, products, defaults, places } = options;
  const lines = linesOf(sent, kept);
  const changes: LineChange[] = [];
  const problems: LineProblem[] = [];
  const suggestions: LineSuggestion[] = [];
  const answer = (): Configured => ({
    items: lines.map(({ item, mark }) => (mark ? { ...item, Product_Rule: mark } : item)),
    from: lines.map(({ from }) => from),
    changes,
    suggestions,
    problems,
  });
  if (!isCpqModule(module)) return answer();
  const nameOf = (id: string, fallback = "") => defaults(id)?.name ?? fallback;
  const active = context ? activeRules(context.rules, "product", module) : [];
  const conditions =
    active.length && context
      ? conditionsOf(module, document, products, context, places)
      : undefined;
  const passed = conditions ? passOn(lines, active, conditions) : new Set<string>();
  removeOrphans(lines, changes);

  const event = previous ? "edit" : "create";
  /** Whether the rule works at this moment, apart from what was just passed on. */
  const now = ({ on }: ProductRule) => on === "both" || on === event;
  const rules = active.filter(
    (rule) => now(rule) || [...passed].some((key) => key.startsWith(`${rule.id} `)),
  );
  if (!conditions || !rules.length) return answer();
  const moved = documentChanged(rules, document, previous);
  acceptSuggestions(sent, lines, rules, defaults);

  // Each rule once per product, in list order; what a rule adds may call for the next one.
  const done = new Set<string>();
  const worked: { rule: ProductRule; base: Line }[] = [];
  for (let open = true; open; ) {
    open = false;
    for (const rule of rules)
      for (const base of basesOf(rule, lines, conditions)) {
        const product = productOf(base) as string;
        const key = `${rule.id} ${product}`;
        if (done.has(key)) continue;
        const missing = now(rule) ? missingCompanions(rule, product, lines, stored) : [];
        const works = passed.has(key) || (now(rule) && (base.fresh || moved));
        if (!works && !missing.length) continue;
        done.add(key);
        open = true;
        if (works) {
          worked.push({ rule, base });
          setFields(rule, base, changes);
        }
        for (const required of works ? rule.required : missing)
          bringCompanion(rule, required, base, lines, defaults, changes);
      }
  }

  for (const rule of rules)
    if (now(rule))
      for (const base of basesOf(rule, lines, conditions))
        check(rule, base, lines, moved ? [] : stored, problems, nameOf);
  for (const { rule, base } of worked) {
    if (!base.fresh) continue;
    for (const { productId, quantity, description, free } of rule.suggested) {
      const product = defaults(productId);
      const units = companionQuantity(quantity, base.item.Quantity);
      if (!product || units <= 0 || lines.some((line) => productOf(line) === productId)) continue;
      if (suggestions.some((one) => one.product.id === productId)) continue;
      suggestions.push({
        rule: { id: rule.id, name: rule.name },
        base: base.item.Product_Name?.name ?? "",
        product: { id: productId, name: product.name },
        quantity: units,
        description: description ?? product.description,
        unitPrice: free ? 0 : product.unitPrice,
        taxes: product.taxes,
        free,
      });
    }
  }
  return answer();
}

/**
 * A companion whose product was taken out stays when another product of its rule needs it too; it
 * then belongs to that one. Answers which rules have to look at which products again.
 */
function passOn(
  lines: readonly Line[],
  rules: readonly ProductRule[],
  conditions: Conditions,
): Set<string> {
  const passed = new Set<string>();
  const here = new Set(lines.map(productOf));
  for (const line of lines) {
    const { mark } = line;
    if (mark?.kind !== "required" || here.has(mark.for)) continue;
    const rule = rules.find(({ id }) => id === mark.id);
    if (!rule?.required.some(({ productId }) => productId === productOf(line))) continue;
    const next = basesOf(rule, lines, conditions).find((base) => {
      const product = productOf(base) as string;
      return !lines.some(
        (one) => productOf(one) === productOf(line) && isCompanion(one.mark, rule, product),
      );
    });
    if (!next) continue;
    line.mark = { ...mark, for: productOf(next) as string };
    passed.add(`${rule.id} ${productOf(next)}`);
  }
  return passed;
}

/** A companion leaves together with the last line of its product. */
function removeOrphans(lines: Line[], changes: LineChange[]): void {
  for (let open = true; open; ) {
    open = false;
    const here = new Set(lines.map(productOf));
    for (let index = lines.length - 1; index >= 0; index--) {
      const { mark, item } = lines[index] as Line;
      if (mark?.kind !== "required" || here.has(mark.for)) continue;
      lines.splice(index, 1);
      changes.push({
        kind: "removed",
        rule: mark.name,
        product: item.Product_Name?.name ?? "",
        quantity: item.Quantity,
      });
      open = true;
    }
  }
}

/** A line that somebody took from the suggestions; the rule says whether it is free. */
function acceptSuggestions(
  sent: readonly LineItemInput[],
  lines: Line[],
  rules: readonly ProductRule[],
  defaults: ProductDefaults,
): void {
  for (const line of lines) {
    const hint = line.from === null ? null : sent[line.from]?.Product_Rule;
    const product = productOf(line);
    if (!hint || line.mark || !product) continue;
    const rule = rules.find(({ id }) => id === hint.id);
    const offer = rule?.suggested.find(({ productId }) => productId === product);
    const base = lines.find(
      (one) => one !== line && rule?.products.some((p) => fitsProduct(p.productId, one)),
    );
    if (!rule || !offer || !base || !defaults(product)) continue;
    line.mark = {
      id: rule.id,
      name: rule.name,
      kind: "suggested",
      for: productOf(base) as string,
      ...(offer.free ? { free: true as const } : {}),
    };
    if (offer.free) line.item = { ...line.item, List_Price: 0, Price_Book_Name: null };
  }
}

const fitsProduct = (wanted: string | null, line: Line) => {
  const product = productOf(line);
  // "Any product" means the ones somebody chose, or a rule would go on with its own additions.
  return product !== null && (wanted === null ? line.mark === null : wanted === product);
};

/** The first line of each product that the rule is for. */
function basesOf(rule: ProductRule, lines: readonly Line[], conditions: Conditions): Line[] {
  if (!conditions.document(rule)) return [];
  const seen = new Set<string>();
  return lines.filter((line) => {
    const entry = rule.products.find(({ productId }) => fitsProduct(productId, line));
    const product = productOf(line);
    if (!entry || !product || seen.has(product)) return false;
    seen.add(product);
    return conditions.line(entry.criteria, line.item);
  });
}

const isCompanion = (mark: LineProductRule | null, rule: ProductRule, base: string) =>
  mark?.kind === "required" && mark.id === rule.id && mark.for === base;

/** What the rule had added to this document and somebody took out of it since. */
function missingCompanions(
  rule: ProductRule,
  base: string,
  lines: readonly Line[],
  stored: readonly StoredLine[],
): RequiredProduct[] {
  return rule.required.filter(
    ({ productId }) =>
      stored.some(
        (row) => lineProduct(row) === productId && isCompanion(markOf(row), rule, base),
      ) && !lines.some((l) => productOf(l) === productId && isCompanion(l.mark, rule, base)),
  );
}

/** Quantity and description that the rule sets on its own product. */
function setFields(rule: ProductRule, base: Line, changes: LineChange[]): void {
  if (!rule.update) return;
  const { item } = base;
  const Quantity = rule.update.Quantity ?? item.Quantity;
  const Description = rule.update.Description ?? item.Description ?? null;
  if (Quantity === item.Quantity && Description === (item.Description ?? null)) return;
  base.item = { ...item, Quantity, Description };
  changes.push(updated(rule, item, base.item));
}

const updated = (rule: ProductRule, before: LineItemInput, after: LineItemInput): LineChange => ({
  kind: "updated",
  rule: rule.name,
  product: after.Product_Name?.name ?? "",
  quantity: after.Quantity,
  ...(before.Quantity === after.Quantity ? {} : { quantityBefore: before.Quantity }),
  ...((before.Description ?? null) === (after.Description ?? null)
    ? {}
    : { description: after.Description ?? "" }),
});

/** Adds a required product, or brings the line that is already there in step with the rule. */
function bringCompanion(
  rule: ProductRule,
  required: RequiredProduct,
  base: Line,
  lines: Line[],
  defaults: ProductDefaults,
  changes: LineChange[],
): void {
  const product = defaults(required.productId);
  const quantity = companionQuantity(required.quantity, base.item.Quantity);
  if (!product || quantity <= 0) return;
  const baseId = productOf(base) as string;
  const mark: LineProductRule = {
    id: rule.id,
    name: rule.name,
    kind: "required",
    for: baseId,
    ...(required.free ? { free: true as const } : {}),
  };
  const same = lines.filter((line) => line !== base && productOf(line) === required.productId);
  const own = same.find((line) => isCompanion(line.mark, rule, baseId));
  if (!own && same.length && required.duplicates === "skip") return;
  const line = own ?? (required.duplicates === "overwrite" ? same[0] : undefined);
  if (line) {
    const before = line.item;
    const changed = before.Quantity !== quantity;
    line.item = {
      ...before,
      Quantity: quantity,
      ...(required.description === null ? {} : { Description: required.description }),
      ...(required.free && (changed || !own) ? { List_Price: 0, Price_Book_Name: null } : {}),
    };
    line.mark = mark;
    line.fresh ||= changed || !own;
    if (changed || (before.Description ?? null) !== (line.item.Description ?? null) || !own)
      changes.push(updated(rule, before, line.item));
    return;
  }
  lines.push({
    from: null,
    mark,
    fresh: true,
    item: {
      Product_Name: { module: "Products", id: required.productId, name: product.name },
      Description: required.description ?? product.description,
      Quantity: quantity,
      List_Price: required.free ? 0 : product.unitPrice,
      Line_Tax: product.taxes,
    },
  });
  changes.push({ kind: "added", rule: rule.name, product: product.name, quantity });
}

/**
 * Products that cannot stand together, and how many units of one may be sold. `agreed` are the rows
 * that were stored already: what stood together before may stay, and so may an unchanged quantity.
 */
function check(
  rule: ProductRule,
  base: Line,
  lines: readonly Line[],
  agreed: readonly StoredLine[],
  problems: LineProblem[],
  nameOf: (id: string, fallback?: string) => string,
): void {
  const product = productOf(base) as string;
  const name = nameOf(product, base.item.Product_Name?.name);
  const index = lines.indexOf(base);
  const before = agreed.filter((row) => lineProduct(row) === product);
  for (const id of rule.excluded) {
    const at = lines.findIndex((line) => line !== base && productOf(line) === id);
    const other = lines[at];
    if (!other || (before.length && agreed.some((row) => lineProduct(row) === id))) continue;
    problems.push({
      index: other.fresh && other.from !== null ? at : index,
      kind: "excluded",
      rule: rule.name,
      product: name,
      other: nameOf(id, other.item.Product_Name?.name),
    });
  }
  if (!rule.limits) return;
  const { min, max } = rule.limits;
  const units = Decimal.sum(
    lines.filter((line) => productOf(line) === product).map(({ item }) => item.Quantity),
  );
  const unitsBefore = Decimal.sum(before.map((row) => Number(row.Quantity) || 0));
  if (before.length && units.compare(unitsBefore) === 0) return;
  if (min !== null && units.compare(min) < 0)
    problems.push({ index, kind: "tooFew", rule: rule.name, product: name, limit: min });
  if (max !== null && units.compare(max) > 0)
    problems.push({ index, kind: "tooMany", rule: rule.name, product: name, limit: max });
}

/**
 * The products on a circle of requirements, or null. A pipe that needs a valve that needs the pipe
 * would go on for ever. Only named products count: "any product" never means an added line.
 */
export function requirementCircle(
  rules: readonly Pick<ProductRule, "products" | "required">[],
): string[] | null {
  const needs = new Map<string, Set<string>>();
  for (const { products, required } of rules)
    for (const { productId } of products) {
      if (productId === null) continue;
      const known = needs.get(productId) ?? new Set();
      for (const one of required) known.add(one.productId);
      needs.set(productId, known);
    }
  const finished = new Set<string>();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    const at = path.indexOf(id);
    if (at >= 0) return path.slice(at);
    if (finished.has(id)) return null;
    path.push(id);
    for (const next of needs.get(id) ?? []) {
      const circle = visit(next);
      if (circle) return circle;
    }
    path.pop();
    finished.add(id);
    return null;
  };
  for (const id of needs.keys()) {
    const circle = visit(id);
    if (circle) return circle;
  }
  return null;
}
