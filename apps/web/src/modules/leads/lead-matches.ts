"use client";

import type { Criteria, ModuleApiName, ModuleRecordReference, RecordData } from "@crm/core/records";
import { useMemo } from "react";
import { useRecordList, useViews } from "@/lib/api/client/hooks";

export interface LeadMatch {
  reference: ModuleRecordReference;
  /** Shown next to the name, so two records with one name can be told apart. */
  detail: string;
  /** The account an existing contact already belongs to. */
  account: ModuleRecordReference | null;
}
export interface LeadMatches {
  accounts: readonly LeadMatch[];
  contacts: readonly LeadMatch[];
  /** True when the contacts share the lead's email, false when only the name is the same. */
  contactByEmail: boolean;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const same = (left: unknown, right: string) =>
  right !== "" && text(left).localeCompare(right, undefined, { sensitivity: "accent" }) === 0;
const contains = (field: string, value: string): Criteria => ({
  field,
  comparator: "contains",
  value,
});

function match(module: ModuleApiName, nameField: string, record: RecordData): LeadMatch {
  const { fields } = record;
  const account = fields.Account_Name;
  const accountRef =
    account && typeof account === "object" && "id" in account
      ? (account as ModuleRecordReference)
      : null;
  return {
    reference: { module, id: record.id, name: text(fields[nameField]) || record.id },
    detail: [accountRef?.name, text(fields.Email), text(fields.Phone)].filter(Boolean).join(", "),
    account: accountRef,
  };
}

function useCandidates(module: ModuleApiName, filters: Criteria | null) {
  const views = useViews(module);
  const viewId = (views.data?.find((view) => view.isDefault) ?? views.data?.[0])?.id ?? "";
  const list = useRecordList(
    module,
    { viewId, page: 1, perPage: 50, ...(filters ? { filters } : {}) },
    { enabled: Boolean(viewId && filters) },
  );
  return filters ? list.data?.records : undefined;
}

/** Existing records a lead could be converted into: the same company, email or full name. */
export function useLeadMatches(lead: RecordData | undefined): LeadMatches {
  const open = lead && lead.fields.Converted__s !== true ? lead.fields : undefined;
  const company = text(open?.Company);
  const email = text(open?.Email);
  const first = text(open?.First_Name);
  const last = text(open?.Last_Name);
  const accountFilters = useMemo(
    () => (company ? contains("Account_Name", company) : null),
    [company],
  );
  const contactFilters = useMemo<Criteria | null>(() => {
    const group = [
      ...(email ? [contains("Email", email)] : []),
      ...(last
        ? [
            {
              groupOperator: "and" as const,
              group: [
                contains("Last_Name", last),
                ...(first ? [contains("First_Name", first)] : []),
              ],
            },
          ]
        : []),
    ];
    return group.length ? { groupOperator: "or", group } : null;
  }, [email, first, last]);
  const accounts = useCandidates("Accounts", accountFilters);
  const contacts = useCandidates("Contacts", contactFilters);
  return useMemo(() => {
    const byEmail = (contacts ?? []).filter((record) => same(record.fields.Email, email));
    const byName = (contacts ?? []).filter(
      (record) =>
        same(record.fields.Last_Name, last) &&
        (first ? same(record.fields.First_Name, first) : !text(record.fields.First_Name)),
    );
    return {
      accounts: (accounts ?? [])
        .filter((record) => same(record.fields.Account_Name, company))
        .map((record) => match("Accounts", "Account_Name", record)),
      contacts: (byEmail.length ? byEmail : byName).map((record) =>
        match("Contacts", "Full_Name", record),
      ),
      contactByEmail: byEmail.length > 0,
    };
  }, [accounts, contacts, company, email, first, last]);
}
