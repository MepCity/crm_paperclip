import { z } from "zod";
import type { FieldDefinition, FieldValue } from "../records/contract";
import { isJsonObject } from "../records/json";
import { DEAL_REGISTRATIONS } from "../records/partners";
import { searchKey } from "../text";

/** How registered deals are checked, who decides and what they become (ADR 0047). Client-safe. */
export const REVIEWERS_MAX = 20;
export const CONFLICT_MODULES = ["Accounts", "Contacts", "Deals", DEAL_REGISTRATIONS] as const;
export type ConflictModule = (typeof CONFLICT_MODULES)[number];
export const CONFLICT_CHECKS = ["company", "email", "phone", "domain"] as const;
export type ConflictCheck = (typeof CONFLICT_CHECKS)[number];
export const MAPPING_TARGETS = ["Accounts", "Deals"] as const;
export type MappingTarget = (typeof MAPPING_TARGETS)[number];

const mapping = z.record(z.string().max(100), z.string().max(100));
export const registrationSettingsSchema = z.strictObject({
  checks: z.array(z.enum(CONFLICT_CHECKS)),
  modules: z.array(z.enum(CONFLICT_MODULES)),
  /** Target field by source field of the registration. */
  mapping: z.strictObject({ Accounts: mapping, Deals: mapping }),
  /** Besides everyone who manages partners. */
  reviewers: z.array(z.uuid()).max(REVIEWERS_MAX, "tooMany"),
});
export type RegistrationSettings = z.infer<typeof registrationSettingsSchema>;

export const DEFAULT_REGISTRATION_SETTINGS: RegistrationSettings = {
  checks: ["company", "email", "phone", "domain"],
  modules: [...CONFLICT_MODULES],
  mapping: {
    Accounts: { Account_Name: "Customer_Company", Phone: "Phone", Website: "Website" },
    Deals: {
      Deal_Name: "Registration_Name",
      Amount: "Amount",
      Closing_Date: "Closing_Date",
      Description: "Description",
    },
  },
  reviewers: [],
};
/** Without these no account and no deal could be made. */
export const MAPPING_REQUIRED: Readonly<Record<MappingTarget, readonly string[]>> = {
  Accounts: ["Account_Name"],
  Deals: ["Deal_Name", "Closing_Date"],
};
/** Set by the approval itself. */
const FIXED = new Set(["Stage", "Account_Name", "Pipeline"]);
const TEXTS = new Set(["text", "textarea"]);
const COPIED = new Set([
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "currency",
  "date",
  "integer",
  "double",
  "decimal",
]);

/** The fields of a registration that can be copied. */
export const mappingSources = (fields: readonly FieldDefinition[]): FieldDefinition[] =>
  fields.filter(
    (field) =>
      !field.readOnly && field.views.edit && COPIED.has(field.dataType) && field.apiName !== "Tag",
  );
/** The fields of an account or a deal that can take one. */
export const mappingFields = (
  target: MappingTarget,
  fields: readonly FieldDefinition[],
): FieldDefinition[] =>
  fields.filter(
    (field) =>
      !field.readOnly &&
      field.views.edit &&
      COPIED.has(field.dataType) &&
      field.apiName !== "Tag" &&
      // A registration knows no place on the map.
      !/_(Latitude|Longitude)$/.test(field.apiName) &&
      !(target === "Deals" && FIXED.has(field.apiName)),
  );
export const fits = (from: FieldDefinition, to: FieldDefinition): boolean =>
  from.dataType === to.dataType ||
  (TEXTS.has(to.dataType) && !["currency", "date"].includes(from.dataType));

type Fields = Readonly<Record<string, FieldValue>>;
export interface Row {
  id: string;
  fields: Fields;
}
export function mapped(
  registration: Fields,
  pairs: Readonly<Record<string, string>>,
  targets: readonly FieldDefinition[],
): Record<string, FieldValue> {
  const known = new Map(targets.map((field) => [field.apiName, field]));
  return Object.fromEntries(
    Object.entries(pairs).flatMap(([to, from]) => {
      const value = registration[from];
      const field = known.get(to);
      if (!field || value === null || value === undefined || value === "") return [];
      return [
        [
          to,
          typeof value === "string" && field.maxLength ? value.slice(0, field.maxLength) : value,
        ],
      ];
    }),
  );
}

/** Mail services everyone can use say nothing about a company. */
const PUBLIC_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.com.tr",
  "ymail.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "yandex.com",
  "yandex.ru",
  "yandex.com.tr",
  "proton.me",
  "protonmail.com",
  "mynet.com",
]);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
/** "Acme Ltd. Şti." and "ACME" are the same company. */
const FORMS =
  /\b(a\.?\s?s|ltd|sti|san|tic|limited|sirketi|anonim|inc|llc|gmbh|corp|co|plc|bv|ag|sa)\b\.?/g;
const companyKey = (value: unknown) => {
  const key = searchKey(text(value));
  const short = key
    .replace(FORMS, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return short || key;
};
const emailKey = (value: unknown) => text(value).toLowerCase();
/** The last ten digits: with or without the code of the country. */
const phoneKey = (value: unknown) => {
  const digits = text(value).replace(/\D/g, "");
  return digits.length >= 7 ? digits.slice(-10) : "";
};
const domainOfMail = (value: unknown) => {
  const domain = emailKey(value).split("@")[1] ?? "";
  return PUBLIC_MAIL.has(domain) ? "" : domain;
};
const domainOfSite = (value: unknown) =>
  text(value)
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .split(/[/?#:]/)[0]
    ?.replace(/^www\./, "") ?? "";

export interface Conflict {
  module: ConflictModule;
  id: string;
  why: ConflictCheck[];
}

/** What the check reads of each module. */
export const CONFLICT_FIELDS: Readonly<Record<ConflictModule, readonly string[]>> = {
  Accounts: ["Account_Name", "Phone", "Website"],
  Contacts: ["Email", "Phone", "Mobile"],
  Deals: ["Deal_Name", "Account_Name"],
  Deal_Registrations: ["Customer_Company", "Email", "Phone", "Website", "Status"],
};

/** The records that may already stand for the customer of a registration. */
export function conflictsOf(
  registration: Row,
  settings: Pick<RegistrationSettings, "checks" | "modules">,
  rows: Readonly<Partial<Record<ConflictModule, readonly Row[]>>>,
): Conflict[] {
  const { fields } = registration;
  const domains = new Set([domainOfMail(fields.Email), domainOfSite(fields.Website)]);
  domains.delete("");
  const mine = {
    company: companyKey(fields.Customer_Company),
    email: emailKey(fields.Email),
    phone: phoneKey(fields.Phone),
  };
  const found: Conflict[] = [];
  const accounts = new Map<string, Partial<Record<ConflictCheck, boolean>>>();
  const add = (
    module: ConflictModule,
    id: string,
    why: Partial<Record<ConflictCheck, boolean>>,
  ) => {
    const reasons = settings.checks.filter((check) => why[check]);
    if (reasons.length && settings.modules.includes(module))
      found.push({ module, id, why: reasons });
  };
  const sameDomain = (row: Fields) =>
    [domainOfMail(row.Email), domainOfSite(row.Website)].some((one) => domains.has(one));
  const reasons = (row: Fields, company: unknown) => ({
    company: mine.company !== "" && companyKey(company) === mine.company,
    email: mine.email !== "" && emailKey(row.Email) === mine.email,
    phone: mine.phone !== "" && [row.Phone, row.Mobile].some((one) => phoneKey(one) === mine.phone),
    domain: sameDomain(row),
  });
  for (const { id, fields: row } of rows.Accounts ?? []) {
    const why = reasons(row, row.Account_Name);
    accounts.set(id, why);
    add("Accounts", id, why);
  }
  for (const { id, fields: row } of rows.Contacts ?? []) add("Contacts", id, reasons(row, ""));
  // A deal has no address of its own: it counts for what its account was found by.
  for (const { id, fields: row } of rows.Deals ?? []) {
    const account = isJsonObject(row.Account_Name) ? String(row.Account_Name.id) : "";
    const why = accounts.get(account) ?? {};
    add("Deals", id, {
      ...why,
      company: why.company || (mine.company !== "" && companyKey(row.Deal_Name) === mine.company),
    });
  }
  for (const { id, fields: row } of rows.Deal_Registrations ?? [])
    if (id !== registration.id && row.Status !== "Rejected")
      add(DEAL_REGISTRATIONS, id, reasons(row, row.Customer_Company));
  return found;
}
