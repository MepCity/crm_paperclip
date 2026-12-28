export const RELATED_LIST_COLUMN_LIMIT = 50;

/** The IDs of the cards made by fields belong to the parent record page. */
export const lookupRelatedListId = (module: string, field: string): string =>
  `custom-${module}-${field}`;

export const linkedRelatedListId = (module: string, field: string): string =>
  `linked-${module}-${field}`.toLowerCase();
