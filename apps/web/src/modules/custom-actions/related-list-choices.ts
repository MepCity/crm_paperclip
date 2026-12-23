"use client";

import { useMemo } from "react";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { createAccountsRelatedLists } from "@/modules/accounts/accounts-related-lists";
import { createContactsRelatedLists } from "@/modules/contacts/contacts-related-lists";
import { createDealsRelatedLists } from "@/modules/deals/deals-related-lists";
import { createLeadsRelatedLists } from "@/modules/leads/leads-related-lists";
import { getModuleScreens } from "@/modules/registry";

/** Modules whose record pages put their related lists together themselves. */
const BUILT = {
  Leads: () => createLeadsRelatedLists(),
  Contacts: () => createContactsRelatedLists(),
  Accounts: () => createAccountsRelatedLists(),
  Deals: () => createDealsRelatedLists(),
};

/** The related lists of a module's record page, as its settings offer them. */
export function useRelatedListChoices(module: string): { id: string; label: string }[] {
  const adapter = useMetadataDisplayAdapter();
  return useMemo(() => {
    const lists = Object.hasOwn(BUILT, module)
      ? BUILT[module as keyof typeof BUILT]()
      : (getModuleScreens().find(({ apiName }) => apiName === module)?.detail.relatedLists ?? []);
    return lists.map(({ id, title }) => ({ id, label: adapter.getRelatedListTitle(id, title) }));
  }, [module, adapter]);
}
