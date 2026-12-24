import { z } from "zod";

// Read by screens too: nothing here touches the server.

export const PERSONAL_KINDS = ["normal", "sensitive"] as const;
export type PersonalKind = (typeof PERSONAL_KINDS)[number];

/** Ways out of the application that personal fields can be kept from. */
export const CHANNELS = ["export", "api", "functions"] as const;
export type Channel = (typeof CHANNELS)[number];
/** `sensitive` keeps only sensitive fields back, `all` every personal field. */
export const LIMITS = ["none", "sensitive", "all"] as const;
export type Limit = (typeof LIMITS)[number];

export const BASES = [
  "not_applicable",
  "consent",
  "contract",
  "legal_obligation",
  "vital_interests",
  "public_tasks",
  "legitimate_interests",
] as const;
export type Basis = (typeof BASES)[number];

export const REQUEST_TYPES = ["access", "rectify", "export", "stop", "delete"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export const CONSENT_METHODS = ["email", "call", "paper"] as const;
/** What the person can allow on the page; a link writes it down as given there. */
export const CONTACT_CHANNELS = ["email", "phone", "survey"] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

/** `pending`: never asked. The last two follow from the clock and are stored nowhere. */
export const CONSENT_STATES = [
  "pending",
  "waiting",
  "obtained",
  "refused",
  "not_responded",
  "expired",
] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];

/** What happens to records on the ground of consent as long as there is none. */
export const WITHOUT_CONSENT = ["process", "restrict", "stop"] as const;
export type WithoutConsent = (typeof WITHOUT_CONSENT)[number];

export const COMPLIANCE_LIMITS = {
  fieldsPerModule: 30,
  text: 2000,
  waitingDays: 365,
  validMonths: 120,
  linkDays: 30,
  /** Records whose basis one call changes. */
  records: 500,
} as const;

/** Modules that hold people when the area is switched on. */
export const DEFAULT_MODULES = ["Leads", "Contacts", "Vendors"] as const;
/** Modules of our own that can hold people; the partners' ones are added by choice. */
export const PEOPLE_MODULES = [
  ...DEFAULT_MODULES,
  "Partner_Contacts",
  "Deal_Registrations",
] as const;

const NOT_MARKABLE = new Set([
  "id",
  "First_Name",
  "Last_Name",
  "Full_Name",
  "Created_Time",
  "Modified_Time",
  "Locked__s",
  "Converted__s",
]);
const MARKABLE_TYPES = new Set([
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "picklist",
  "multiselectpicklist",
  "date",
  "datetime",
  "integer",
  "currency",
  "double",
  "bigint",
  "boolean",
  "imageupload",
  "fileupload",
]);

/** The name of a person and what links records together cannot be marked. */
export const isMarkable = (field: {
  apiName: string;
  dataType: string;
  formula?: unknown;
}): boolean =>
  MARKABLE_TYPES.has(field.dataType) && !field.formula && !NOT_MARKABLE.has(field.apiName);

const text = z.string().trim().max(COMPLIANCE_LIMITS.text);
const formSchema = z.strictObject({
  purpose: text,
  statement: text,
  privacy: text,
  extra: text,
  channels: z.array(z.enum(CONTACT_CHANNELS)).max(CONTACT_CHANNELS.length),
});
export type ConsentForm = z.infer<typeof formSchema>;

export const complianceInputSchema = z.strictObject({
  enabled: z.boolean(),
  modules: z.array(z.string().min(1).max(100)).max(50),
  fields: z.record(
    z.string().min(1).max(100),
    z.record(z.string().min(1).max(100), z.enum(PERSONAL_KINDS)),
  ),
  limits: z.strictObject({
    export: z.enum(LIMITS),
    api: z.enum(LIMITS),
    functions: z.enum(LIMITS),
  }),
  consent: z.strictObject({
    waitingDays: z.number().int().min(1).max(COMPLIANCE_LIMITS.waitingDays),
    /** Null: a consent holds until the person takes it back. */
    validMonths: z.number().int().min(1).max(COMPLIANCE_LIMITS.validMonths).nullable(),
    without: z.enum(WITHOUT_CONSENT),
    /** What `restrict` forbids. */
    restricted: z.strictObject({ edit: z.boolean(), email: z.boolean() }),
  }),
  forms: z.strictObject({ tr: formSchema, en: formSchema }),
});
export type ComplianceInput = z.infer<typeof complianceInputSchema>;
export interface ComplianceSettings extends ComplianceInput {
  revision: number;
}

export const FORMS: ComplianceInput["forms"] = {
  tr: {
    purpose: "Size ulaşabilmek ve talebinizi yerine getirebilmek için bilgilerinizi işliyoruz.",
    statement: "Kişisel verilerimin yukarıdaki amaçla işlenmesine onay veriyorum.",
    privacy: "Onayınızı istediğiniz zaman geri alabilirsiniz.",
    extra: "",
    channels: ["email", "phone"],
  },
  en: {
    purpose: "We process your details to stay in touch with you and to handle your request.",
    statement: "I agree to the processing of my personal data for the purpose above.",
    privacy: "You can withdraw your consent at any time.",
    extra: "",
    channels: ["email", "phone"],
  },
};

export const NO_COMPLIANCE: ComplianceSettings = {
  enabled: false,
  modules: [],
  fields: {},
  limits: { export: "none", api: "none", functions: "none" },
  consent: {
    waitingDays: 30,
    validMonths: null,
    without: "process",
    restricted: { edit: true, email: true },
  },
  forms: FORMS,
  revision: 0,
};

export interface StoredConsent {
  status: "waiting" | "obtained" | "refused";
  expiresAt: string | null;
  givenOn: string | null;
  method: string | null;
  channels: ContactChannel[];
}

/** The state of a consent now. */
export function consentState(consent: StoredConsent | null, now: Date): ConsentState {
  if (!consent) return "pending";
  if (!consent.expiresAt || Date.parse(consent.expiresAt) > now.getTime()) return consent.status;
  return consent.status === "waiting"
    ? "not_responded"
    : consent.status === "obtained"
      ? "expired"
      : consent.status;
}

/** The personal fields of a module that a channel leaves out. */
export function withheldFields(
  settings: ComplianceSettings,
  module: string,
  channel: Channel,
): string[] {
  const limit = settings.limits[channel];
  if (!settings.enabled || limit === "none" || !settings.modules.includes(module)) return [];
  return Object.entries(settings.fields[module] ?? {}).flatMap(([field, kind]) =>
    limit === "all" || kind === "sensitive" ? [field] : [],
  );
}

export interface Standing {
  basis: Basis;
  note: string;
  stopped: { at: string; by: string } | null;
  consent: StoredConsent | null;
}

/** What may not be done with a record now: its lock, or a consent that is missing. */
export function forbidden(
  settings: ComplianceSettings,
  standing: Standing,
  now: Date,
): { edit: boolean; email: boolean } {
  if (!settings.enabled) return { edit: false, email: false };
  if (standing.stopped) return { edit: true, email: true };
  if (standing.basis !== "consent" || consentState(standing.consent, now) === "obtained")
    return { edit: false, email: false };
  const { without, restricted } = settings.consent;
  return {
    edit: without === "stop" || (without === "restrict" && restricted.edit),
    email: without === "stop" || (without === "restrict" && restricted.email),
  };
}

export interface PrivacyEvent {
  id: string;
  kind: string;
  detail: Record<string, unknown>;
  /** Null when the person did it on the public page. */
  actorId: string | null;
  at: string;
}
export interface PersonRequest {
  id: string;
  module: string;
  recordId: string;
  type: RequestType;
  via: "manual" | "link";
  note: string;
  status: "open" | "closed";
  createdBy: string | null;
  createdAt: string;
  closedBy: string | null;
  closedAt: string | null;
}
export interface RecordPrivacy {
  /** How the record came in: by hand, a file, a web form… */
  source: string | null;
  normal: number;
  sensitive: number;
  basis: Basis;
  note: string;
  stopped: { at: string; by: string } | null;
  consent: {
    state: ConsentState;
    expiresAt: string | null;
    givenOn: string | null;
    method: string | null;
    channels: ContactChannel[];
    /** Without an address a consent belongs to this record alone. */
    shared: boolean;
  };
  /** What the settings forbid at this moment because there is no consent. */
  restricted: { edit: boolean; email: boolean };
  requests: PersonRequest[];
  history: PrivacyEvent[];
}

export const consentInputSchema = z.strictObject({
  status: z.enum(["obtained", "refused"]),
  method: z.enum(CONSENT_METHODS),
  givenOn: z.iso.date(),
  note: z.string().trim().max(1000),
  channels: z.array(z.enum(CONTACT_CHANNELS)).max(CONTACT_CHANNELS.length),
});
export type ConsentInput = z.infer<typeof consentInputSchema>;
