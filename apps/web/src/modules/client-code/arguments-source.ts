import { DISCOUNT_FIELDS } from "@crm/core/records/write-conflict";

/**
 * Part of the interface that a widget and a script load: what an argument may be. One that is
 * something else is refused before anything is asked, never made to fit: JSON alone would turn a
 * wrong number into `null` and leave out a value that is missing.
 */
export const ARGUMENTS_SOURCE = `const TONES = ["info", "success", "warning", "danger"];
  const isObject = (value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const kind = Object.getPrototypeOf(value);
    return kind === null || Object.getPrototypeOf(kind) === null;
  };
  /** Texts, numbers, true and false, null, dates, and lists and objects of these. */
  const isData = (value) => {
    if (value === null || typeof value === "string" || typeof value === "boolean") return true;
    if (typeof value === "number") return Number.isFinite(value);
    if (value instanceof Date) return !Number.isNaN(value.getTime());
    if (Array.isArray(value)) {
      // Unlike "every", this sees a place that holds nothing.
      for (let index = 0; index < value.length; index++) if (!isData(value[index])) return false;
      return true;
    }
    return isObject(value) && Object.values(value).every(isData);
  };
  /**
   * The request of an update, or null. Of a record that it names go only the values that the
   * server compares for these: a large record would not fit into one message.
   */
  const updateOf = (given) => {
    if (given.length < 4) return ["update", ...given];
    const [module, id, values, seen] = given;
    if (given.length > 4) return null;
    if (seen === null) return ["update", module, id, values, { seen }];
    if (!isObject(values) || !isObject(seen)) return null;
    const names = new Set(Object.keys(values));
    const together = ${JSON.stringify(DISCOUNT_FIELDS)};
    if (together.some((name) => names.has(name))) for (const name of together) names.add(name);
    const held = Object.entries(seen).filter(([name]) => names.has(name));
    // It is that record, or at least some of its values.
    if (Object.hasOwn(seen, "id") ? seen.id !== id : !held.length) return null;
    return ["update", module, id, values, { seen: Object.fromEntries(held) }];
  };`;
