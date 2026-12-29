import { DISCOUNT_FIELDS } from "@crm/core/records/write-conflict";

/**
 * Part of the interface that a widget and a script load: of a record that an `update` names, only
 * what the server compares for these values. A large record would not fit into one message. What
 * the record lacks stays out, and what is no record goes on as it is, for the page to refuse.
 */
export const SEEN_SOURCE = `const seenOf = (values, seen) => {
    if (!seen || typeof seen !== "object") return seen;
    const names = new Set(Object.keys(values ?? {}));
    const together = ${JSON.stringify(DISCOUNT_FIELDS)};
    if (together.some((name) => names.has(name))) for (const name of together) names.add(name);
    return Object.fromEntries(Object.entries(seen).filter(([name]) => names.has(name)));
  };`;
