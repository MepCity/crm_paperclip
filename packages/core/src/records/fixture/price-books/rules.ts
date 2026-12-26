import { randomUUID } from "node:crypto";
import { errorText, ValidationError } from "../../../errors";
import type { JsonObject } from "../../contract";
import { checkedPriceRanges, isPricingModel, PRICE_RANGES_FIELD } from "../../price-books";
import type { FixtureModuleHooks } from "../hooks";

/** Ranges belong to a pricing model; without one the book gives no discount and keeps no ranges. */
export const priceBookRules: NonNullable<FixtureModuleHooks["applyRules"]> = (
  fields,
  input,
  _previous,
  _ctx,
  options,
) => {
  const sent = fields[PRICE_RANGES_FIELD];
  // A book imported without a range file can arrive empty.
  if (
    options?.allowEmptyLines &&
    Object.hasOwn(input, PRICE_RANGES_FIELD) &&
    Array.isArray(sent) &&
    sent.length &&
    !isPricingModel(fields.Pricing_Model)
  )
    throw new ValidationError(
      {
        [PRICE_RANGES_FIELD]: [errorText("requiredField", "This field is required.")],
      },
      undefined,
      "mandatory",
    );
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
