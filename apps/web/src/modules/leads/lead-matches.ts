"use client";

import type { Criteria, ModuleApiName, RecordData } from "@crm/core/records";
import { useMemo } from "react";
import { useModule, useRecordList, useViews } from "@/lib/api/client/hooks";
import {
  accountCriteria,
  CANDIDATES_PER_PAGE,
  contactCriteria,
  hidesEmail,
  type LeadMatches,
  leadKeys,
  selectMatches,
} from "./lead-match-rules";

export { type LeadMatch, readLeadMatches } from "./lead-match-rules";

function useCandidates(module: ModuleApiName, filters: Criteria | null) {
  const views = useViews(module);
  const viewId = (views.data?.find((view) => view.isDefault) ?? views.data?.[0])?.id ?? "";
  const list = useRecordList(
    module,
    { viewId, page: 1, perPage: CANDIDATES_PER_PAGE, ...(filters ? { filters } : {}) },
    { enabled: Boolean(viewId && filters) },
  );
  return filters ? list.data?.records : undefined;
}

/** Existing records a lead could be converted into: the same company, email or full name. */
export function useLeadMatches(lead: RecordData | undefined): LeadMatches {
  const { company, email: address, first, last } = leadKeys(lead);
  const contactModule = useModule("Contacts");
  const email = contactModule.data && !hidesEmail(contactModule.data) ? address : "";
  const accountFilters = useMemo(() => accountCriteria({ company }), [company]);
  const contactFilters = useMemo(
    () => contactCriteria({ email, first, last }),
    [email, first, last],
  );
  const accounts = useCandidates("Accounts", accountFilters);
  const contacts = useCandidates("Contacts", contactFilters);
  return useMemo(
    () => selectMatches({ company, email, first, last }, accounts, contacts),
    [accounts, contacts, company, email, first, last],
  );
}
