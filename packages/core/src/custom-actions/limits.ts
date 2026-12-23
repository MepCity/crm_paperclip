import type { ArgumentType } from "../functions/model";

/** Links one module can have. */
export const MAX_LINKS = 10;
/** Buttons one module can have, in all its places together. */
export const MAX_BUTTONS = 50;
export const MAX_BUTTON_NAME = 30;
/** Selected records one click on a button of the mass action menu can take along. */
export const MAX_BUTTON_RECORDS = 100;

/** Where a button is shown: three places on a record, three in a list, one in a related list. */
export const BUTTON_PLACES = [
  "create",
  "edit",
  "details",
  "list",
  "row",
  "mass",
  "related",
] as const;
export type ButtonPlace = (typeof BUTTON_PLACES)[number];

/** The places that belong to a page layout. */
export const LAYOUT_PLACES: readonly ButtonPlace[] = ["create", "edit", "details"];

/** The places where a button stands on exactly one stored record. */
export const RECORD_PLACES: readonly ButtonPlace[] = ["edit", "details", "row", "related"];

/** What an argument of a function can start with in a place, besides a fixed value. */
export function argumentSources(
  place: ButtonPlace,
  type: ArgumentType,
): { record: boolean; fields: boolean } {
  if (type === "record") return { record: RECORD_PLACES.includes(place), fields: false };
  if (place === "list") return { record: false, fields: false };
  // Values of several records fit into a list, or side by side into a text.
  if (place === "mass") return { record: false, fields: type === "list" || type === "string" };
  return { record: false, fields: true };
}
