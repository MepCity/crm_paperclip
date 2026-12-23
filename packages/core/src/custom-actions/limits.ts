/** Links one module can have. */
export const MAX_LINKS = 10;
/** Buttons one module can have, in all its places together. */
export const MAX_BUTTONS = 50;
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
