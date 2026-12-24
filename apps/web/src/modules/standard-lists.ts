import { createAccountsRelatedLists } from "./accounts/accounts-related-lists";
import { createContactsRelatedLists } from "./contacts/contacts-related-lists";
import { createDealsRelatedLists } from "./deals/deals-related-lists";
import { createLeadsRelatedLists } from "./leads/leads-related-lists";
import { arrangeLists } from "./record-page-table";
import { resolveModuleScreenByApiName } from "./registry";
import type { RelatedListDefinition } from "./types";

/** Modules whose record page builds its related lists for the record it shows. */
const LISTS: Readonly<Record<string, () => readonly RelatedListDefinition[]>> = {
  Leads: () => createLeadsRelatedLists(),
  Contacts: () => createContactsRelatedLists(),
  Accounts: () => createAccountsRelatedLists(),
  Deals: () => createDealsRelatedLists(),
};

/** The related lists every record page of a module starts with. */
export const standardLists = (module: string): readonly RelatedListDefinition[] =>
  arrangeLists(
    module,
    LISTS[module]?.() ?? resolveModuleScreenByApiName(module)?.detail.relatedLists ?? [],
  );
