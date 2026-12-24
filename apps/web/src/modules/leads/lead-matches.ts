"use client";

import { isClosed, isMaskText } from "@crm/core/masking/model";
import type {
  Criteria,
  ModuleApiName,
  ModuleMetadata,
  ModuleRecordReference,
  RecordData,
  RecordService,
} from "@crm/core/records";
import { sameText } from "@crm/core/text";
import { useMemo } from "react";
import { useModule, useRecordList, useViews } from "@/lib/api/client/hooks";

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
const same = (left: unknown, right: string) => right !== "" && sameText(text(left), right);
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

function leadKeys(lead: RecordData | undefined) {
  const open = lead && lead.fields.Converted__s !== true ? lead.fields : undefined;
  return {
    company: text(open?.Company),
    // A mask is nobody's address.
    email: isMaskText(open?.Email) ? "" : text(open?.Email),
    first: text(open?.First_Name),
    last: text(open?.Last_Name),
  };
}
/** Contacts cannot be searched by an address somebody only sees a mask of. */
const hidesEmail = ({ fields }: Pick<ModuleMetadata, "fields">) =>
  isClosed(fields.find(({ apiName }) => apiName === "Email"));
type LeadKeys = ReturnType<typeof leadKeys>;

const accountCriteria = ({ company }: Pick<LeadKeys, "company">): Criteria | null =>
  company ? contains("Account_Name", company) : null;

function contactCriteria({ email, first, last }: Omit<LeadKeys, "company">): Criteria | null {
  const group: Criteria[] = [
    ...(email ? [contains("Email", email)] : []),
    ...(last
      ? [
          {
            groupOperator: "and" as const,
            group: [contains("Last_Name", last), ...(first ? [contains("First_Name", first)] : [])],
          },
        ]
      : []),
  ];
  return group.length ? { groupOperator: "or", group } : null;
}

function selectMatches(
  { company, email, first, last }: LeadKeys,
  accounts: readonly RecordData[] = [],
  contacts: readonly RecordData[] = [],
): LeadMatches {
  const byEmail = contacts.filter((record) => same(record.fields.Email, email));
  const byName = contacts.filter(
    (record) =>
      same(record.fields.Last_Name, last) &&
      (first ? same(record.fields.First_Name, first) : !text(record.fields.First_Name)),
  );
  return {
    accounts: accounts
      .filter((record) => same(record.fields.Account_Name, company))
      .map((record) => match("Accounts", "Account_Name", record)),
    contacts: (byEmail.length ? byEmail : byName).map((record) =>
      match("Contacts", "Full_Name", record),
    ),
    contactByEmail: byEmail.length > 0,
  };
}

const CANDIDATES_PER_PAGE = 50;

/** The same matches as `useLeadMatches`, read once; Mass Convert decides with them per lead. */
export async function readLeadMatches(
  service: Pick<RecordService, "listViews" | "list" | "getModule">,
  lead: RecordData,
): Promise<LeadMatches> {
  const keys = leadKeys(lead);
  if (keys.email && hidesEmail(await service.getModule("Contacts"))) keys.email = "";
  const read = async (module: ModuleApiName, filters: Criteria | null) => {
    if (!filters) return [];
    const views = await service.listViews(module);
    const viewId = (views.find((view) => view.isDefault) ?? views[0])?.id;
    if (!viewId) return [];
    const query = { viewId, page: 1, perPage: CANDIDATES_PER_PAGE, filters };
    return (await service.list(module, query)).records;
  };
  const [accounts, contacts] = await Promise.all([
    read("Accounts", accountCriteria(keys)),
    read("Contacts", contactCriteria(keys)),
  ]);
  return selectMatches(keys, accounts, contacts);
}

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
