import type { OrganizationFormat } from "@crm/core/format";

export interface CompanyDetails {
  name: string;
  displayId: string;
  email: string | null;
  phone: string | null;
  mobile: string | null;
  fax: string | null;
  website: string | null;
  address: string | null;
  accessUrl: string;
}

/** What the Company Details editor sends; empty contact fields are stored as "not provided". */
export interface CompanyDetailsInput {
  name: string;
  email?: string | null;
  phone?: string | null;
  mobile?: string | null;
  fax?: string | null;
  website?: string | null;
  address?: string | null;
}

/** Read-only screen boundary (the time zone is stored and passed separately); editing and licensing contracts remain unresearched. */
export interface CompanyDetailsPort {
  readCompanyDetails(): Promise<CompanyDetails>;
  /** Organization number/date format; `null` when unset (callers fall back to the default). */
  readOrganizationFormat(): Promise<OrganizationFormat | null>;
}
