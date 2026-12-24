import { z } from "zod";

/**
 * Signals: what customers did, told to the owner of the record (ADR 0039). Client-safe: the
 * catalogue of the built-in signals and the shapes that the pages and the server share.
 */
export const BUILT_IN_SIGNALS = [
  "webform_submitted",
  "portal_added",
  "portal_changed",
  "appointment_booked",
  "appointment_rescheduled",
  "appointment_cancelled",
  "call_missed",
  "case_created",
  "case_commented",
  "case_escalated",
  "campaign_responded",
  "cadence_finished",
  "cadence_left",
  "note_added",
] as const;
export type BuiltInSignal = (typeof BUILT_IN_SIGNALS)[number];
export type CustomSignalKey = `custom:${string}`;
export type SignalSource = BuiltInSignal | CustomSignalKey;

export const isBuiltInSignal = (value: string): value is BuiltInSignal =>
  (BUILT_IN_SIGNALS as readonly string[]).includes(value);
export const customKey = (id: string): CustomSignalKey => `custom:${id}`;
export const customIdOf = (source: string): string | null =>
  source.startsWith("custom:") ? source.slice("custom:".length) : null;

/** Signals of the reference that only an outside account could report; the page says so. */
export const UNAVAILABLE_SIGNALS = [
  "email_received",
  "email_competitor",
  "email_opened",
  "email_clicked",
  "email_bounced",
  "campaign_opened",
  "campaign_clicked",
  "campaign_hard_bounce",
  "campaign_soft_bounce",
  "survey_answered",
  "survey_visited",
  "chat_missed",
  "case_replied",
  "case_overdue",
  "case_rated",
  "case_mentioned",
  "facebook_post",
  "facebook_comment",
  "facebook_like",
  "facebook_message",
  "twitter_mention",
  "twitter_reply",
  "twitter_message",
  "event_ticket_bought",
  "event_ticket_refunded",
  "event_ticket_cancelled",
  "webinar_registered",
  "message_received",
] as const;
export type UnavailableSignal = (typeof UNAVAILABLE_SIGNALS)[number];

export interface SignalServiceRow {
  id: string;
  signals: readonly BuiltInSignal[];
  unavailable: readonly UnavailableSignal[];
}
/** The rows of the settings page in the order of the reference, then the services only we have. */
export const SIGNAL_SERVICES = [
  { id: "email", signals: [], unavailable: ["email_received", "email_competitor"] },
  {
    id: "email_insights",
    signals: [],
    unavailable: ["email_opened", "email_clicked", "email_bounced"],
  },
  { id: "calls", signals: ["call_missed"], unavailable: [] },
  { id: "surveys", signals: [], unavailable: ["survey_answered", "survey_visited"] },
  {
    id: "campaigns",
    signals: ["campaign_responded"],
    unavailable: [
      "campaign_opened",
      "campaign_clicked",
      "campaign_hard_bounce",
      "campaign_soft_bounce",
    ],
  },
  { id: "live_chat", signals: [], unavailable: ["chat_missed"] },
  {
    id: "cases",
    signals: ["case_created", "case_commented", "case_escalated"],
    unavailable: ["case_replied", "case_overdue", "case_rated", "case_mentioned"],
  },
  {
    id: "facebook",
    signals: [],
    unavailable: ["facebook_post", "facebook_comment", "facebook_like", "facebook_message"],
  },
  {
    id: "twitter",
    signals: [],
    unavailable: ["twitter_mention", "twitter_reply", "twitter_message"],
  },
  {
    id: "events",
    signals: [],
    unavailable: ["event_ticket_bought", "event_ticket_refunded", "event_ticket_cancelled"],
  },
  { id: "webinars", signals: [], unavailable: ["webinar_registered"] },
  { id: "business_messages", signals: [], unavailable: ["message_received"] },
  { id: "webforms", signals: ["webform_submitted"], unavailable: [] },
  { id: "portals", signals: ["portal_added", "portal_changed"], unavailable: [] },
  {
    id: "appointments",
    signals: ["appointment_booked", "appointment_rescheduled", "appointment_cancelled"],
    unavailable: [],
  },
  { id: "cadences", signals: ["cadence_finished", "cadence_left"], unavailable: [] },
  { id: "notes", signals: ["note_added"], unavailable: [] },
] as const satisfies readonly SignalServiceRow[];
export type SignalServiceId = (typeof SIGNAL_SERVICES)[number]["id"];

export const serviceOf = (signal: BuiltInSignal): SignalServiceId =>
  (SIGNAL_SERVICES as readonly SignalServiceRow[]).find(({ signals }) => signals.includes(signal))
    ?.id as SignalServiceId;

/**
 * Signals the reference does not have. They are off, and the settings page lists one only where
 * the organization has had it on, so that it can be switched off and on again (0339 keeps them on
 * where they were).
 */
const OURS: ReadonlySet<string> = new Set([
  "webform_submitted",
  "portal_added",
  "portal_changed",
  "appointment_booked",
  "appointment_rescheduled",
  "appointment_cancelled",
  "campaign_responded",
  "cadence_finished",
  "cadence_left",
  "note_added",
]);
export const isOurs = (source: string): boolean => OURS.has(source);
/** Comments are the work of colleagues rather than of customers. */
export const enabledAtFirst = (source: string): boolean =>
  !OURS.has(source) && source !== "case_commented";

export const SIGNAL_LIMITS = {
  definitions: 50,
  recipients: 20,
  perRequest: 100,
  actions: 3,
  subject: 100,
  message: 1000,
  iconBytes: 50_000,
  keptDays: 90,
} as const;

const recipientId = z.string().min(1).max(64);
export const signalRecipientSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("user"), id: recipientId }),
  z.strictObject({ kind: z.literal("role"), id: recipientId }),
  z.strictObject({ kind: z.literal("group"), id: recipientId }),
]);
export type SignalRecipient = z.infer<typeof signalRecipientSchema>;

export const signalSettingsSchema = z
  .array(
    z.strictObject({
      source: z.string().min(1).max(60),
      enabled: z.boolean(),
      alsoNotify: z.array(signalRecipientSchema).max(SIGNAL_LIMITS.recipients),
    }),
  )
  .max(200)
  .refine((list) => new Set(list.map(({ source }) => source)).size === list.length, "duplicate");
export type SignalSetting = {
  source: SignalSource;
  enabled: boolean;
  /** Besides the owner of the record, who always hears of it. */
  alsoNotify: SignalRecipient[];
};

/** Pictures a browser shows without running anything in them. */
export const ICON_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

export const definitionInputSchema = z.strictObject({
  label: z.string().trim().min(1, "required").max(100),
  service: z.string().trim().min(1, "required").max(100),
  /** Omitted: the picture stays; null: none. */
  icon: z.string().max(70_000).nullable().optional(),
});
export type SignalDefinitionInput = z.input<typeof definitionInputSchema>;
export interface SignalDefinition {
  id: string;
  label: string;
  service: string;
  namespace: string;
  hasIcon: boolean;
  createdAt: string;
}

const letters = (text: string) =>
  text
    .replaceAll("ı", "i")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50)
    .replace(/_+$/, "");
/** The name code raises a signal by, made from its two texts; it never changes afterwards. */
export const namespaceOf = (service: string, label: string): string =>
  `${letters(service) || "service"}.${letters(label) || "signal"}`;

const webAddress = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      return ["https:", "http:"].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }, "address");
export const signalActionSchema = z.object({
  type: z.literal("link"),
  open_in: z.enum(["tab", "popup"]),
  display_name: z.string().trim().min(1, "required").max(100),
  url: webAddress,
});
export type SignalAction = z.infer<typeof signalActionSchema>;

/** One signal in a request to the REST API, as the reference writes it. */
export const raisedSignalSchema = z
  .object({
    signal_namespace: z.string().trim().min(1, "required").max(130),
    subject: z.string().trim().min(1, "required").max(SIGNAL_LIMITS.subject),
    message: z.string().trim().max(SIGNAL_LIMITS.message).default(""),
    email: z.string().trim().max(254).optional(),
    id: z.string().trim().max(64).optional(),
    module: z.enum(["Leads", "Contacts"]).optional(),
    /** Ours: the same value sent again raises nothing a second time. */
    request_id: z.string().trim().min(1).max(100).optional(),
    actions: z.array(signalActionSchema).max(SIGNAL_LIMITS.actions).default([]),
  })
  .refine(({ email, id }) => Boolean(email) !== Boolean(id), {
    path: ["email"],
    message: "one_target",
  });

export interface SignalRecordRef {
  module: string;
  id: string;
  /** As the reader sees it; null when the name is hidden from them. */
  name: string | null;
}
/** A signal as one person may see it. */
export interface SignalView {
  id: string;
  source: SignalSource;
  /** Only for signals an administrator made. */
  custom: { label: string; service: string; hasIcon: boolean } | null;
  record: SignalRecordRef;
  cause: SignalRecordRef | null;
  subject: string;
  message: string;
  actions: SignalAction[];
  raisedAt: string;
}
export interface SignalPage {
  signals: SignalView[];
  nextCursor: string | null;
}

/** A signal a person can choose to hear of or not. */
export interface SignalChoice {
  source: SignalSource;
  custom: { label: string; service: string } | null;
  muted: boolean;
}

export type SignalTextPart = { text: string; bold?: true; italic?: true } | { lineBreak: true };
/** `*bold*`, `^italic^` and `~br~` of a message; everything else is plain text. */
export function signalText(message: string): SignalTextPart[] {
  return message
    .split(/(~br~|\r?\n|\*[^*\r\n]+\*|\^[^^\r\n]+\^)/)
    .flatMap((part): SignalTextPart[] => {
      if (!part) return [];
      if (part === "~br~" || /^\r?\n$/.test(part)) return [{ lineBreak: true }];
      if (part.length > 2 && part.startsWith("*") && part.endsWith("*"))
        return [{ text: part.slice(1, -1), bold: true }];
      if (part.length > 2 && part.startsWith("^") && part.endsWith("^"))
        return [{ text: part.slice(1, -1), italic: true }];
      return [{ text: part }];
    });
}
