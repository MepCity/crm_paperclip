import { randomUUID } from "node:crypto";
import type { JsonObject } from "../../contract";
import { checkedPriceRanges, isPricingModel, PRICE_RANGES_FIELD } from "../../price-books";
import type { FixtureModuleHooks } from "../hooks";

/** Ranges belong to a pricing model; without one the book gives no discount and keeps no ranges. */
export const priceBookRules: NonNullable<FixtureModuleHooks["applyRules"]> = (
  fields,
  _input,
  _previous,
  _ctx,
  options,
) => {
  const sent = fields[PRICE_RANGES_FIELD];
  // A file cannot carry the ranges: such a book arrives without them, like a document's lines.
  const empty = options?.allowEmptyLines === true && !(Array.isArray(sent) && sent.length);
  if (!isPricingModel(fields.Pricing_Model) || empty) {
    fields[PRICE_RANGES_FIELD] = [];
    return;
  }
  const used = new Set<string>();
  fields[PRICE_RANGES_FIELD] = checkedPriceRanges(sent).map(({ id: own, ...range }) => {
    const id = own && !used.has(own) ? own : randomUUID();
    used.add(id);
    return { id, ...range } satisfies JsonObject;
  });
};
