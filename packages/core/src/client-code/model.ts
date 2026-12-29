import { z } from "zod";
import { MAX_FIELD_API_NAME } from "../records/address-fields";
import { MAX_FIELD_FILE_BYTES } from "../records/files";

/** Shared with the browser (ADR 0034). */
export const CLIENT_CODE_LIMITS = {
  scripts: 200,
  /** Of these, the ones people start in the command window. */
  commands: 30,
  /** Scripts that are on for one page of one module. */
  scriptsPerPage: 10,
  codeBytes: 100 * 1024,
  /** Time for one event; a question to the person is not counted. */
  eventMs: 10_000,
  /** Messages of one frame in ten seconds, and the length of one. */
  messages: 200,
  messageLength: 256 * 1024,
  changes: 500,
  calls: 50,
  questions: 5,
  /** Record requests of one person in a minute, checked by the server. */
  callsPerMinute: 120,
  /** The name of a module or field, or an id; and `Subform.Column`. */
  nameLength: MAX_FIELD_API_NAME,
  fieldPathLength: 2 * MAX_FIELD_API_NAME + 1,
  /** One file a widget sends or reads; all it sends in ten seconds, and all it reads at once. */
  fileBytes: MAX_FIELD_FILE_BYTES,
  fileBytesAtOnce: 100_000_000,
  /** Files the widgets of one person send or read in a minute, checked by the server. */
  filesPerMinute: 30,
  textLength: 1_000,
  /** A message a widget prepares for the compose window; its files together weigh `fileBytes`. */
  mailSubjectLength: 998,
  mailTextLength: 50_000,
  mailFiles: 30,
  resources: 200,
  resourceBytes: 5 * 1024 ** 2,
  resourceVersions: 10,
  /** Different files the scripts of one page load together. */
  resourcesPerPage: 5,
  widgets: 200,
  /** The archive as it is sent, and what it may unpack to. */
  widgetArchiveBytes: 25 * 1024 ** 2,
  widgetBytes: 50 * 1024 ** 2,
  widgetFiles: 500,
  widgetVersions: 5,
  widgetHosts: 10,
} as const;

/**
 * What the frame of a packed widget may do. Its files are answered with the same rights: the
 * browser keeps to the stricter of the two. A file it makes is saved by the browser of the person.
 */
export const WIDGET_SANDBOX = "allow-scripts allow-forms allow-downloads";

export const SCRIPT_PAGES = ["create", "edit", "clone", "detail", "list", "command"] as const;
export type ScriptPage = (typeof SCRIPT_PAGES)[number];
export const SCRIPT_EVENTS = [
  "load",
  "change",
  "save",
  "field",
  "before_update",
  "before_view_change",
  "run",
] as const;
export type ScriptEvent = (typeof SCRIPT_EVENTS)[number];

/** Names, so they are the same in every language. */
export const EVENT_NAMES: Readonly<Record<ScriptEvent, string>> = {
  load: "onLoad",
  change: "onChange",
  save: "onSave",
  field: "onChange",
  before_update: "onBeforeUpdate",
  before_view_change: "onBeforeCustomViewChange",
  run: "onRun",
};

const FORM: readonly ScriptEvent[] = ["load", "change", "save", "field"];
/** `field` is the change of one field; the others belong to the page as a whole. */
export const PAGE_EVENTS: Readonly<Record<ScriptPage, readonly ScriptEvent[]>> = {
  create: FORM,
  edit: FORM,
  clone: FORM,
  detail: ["load", "before_update"],
  list: ["load", "before_view_change"],
  command: ["run"],
};

const bytes = (text: string) => new TextEncoder().encode(text).length;

export const scriptInputSchema = z
  .object({
    name: z.string().trim().min(1, "required").max(100),
    description: z.string().trim().max(1000),
    /** Empty for a command, which runs on whatever page is open. */
    module: z.string().max(100),
    page: z.enum(SCRIPT_PAGES),
    event: z.enum(SCRIPT_EVENTS),
    field: z.string().min(1, "required").max(100).nullable(),
    code: z
      .string()
      .refine((code) => bytes(code) <= CLIENT_CODE_LIMITS.codeBytes, "too_long")
      // The database keeps no NUL.
      .transform((code) => code.replaceAll("\0", "")),
    /** Static resources, run before the code in this order. */
    resourceIds: z
      .array(z.uuid())
      .max(CLIENT_CODE_LIMITS.resourcesPerPage)
      .refine((ids) => new Set(ids).size === ids.length, "duplicate")
      .default([]),
  })
  .refine(({ page, module }) => (page === "command") === (module === ""), {
    path: ["module"],
    message: "required",
  })
  .refine(({ page, event }) => PAGE_EVENTS[page].includes(event), {
    path: ["event"],
    message: "invalid",
  })
  .refine(({ event, field }) => (event === "field") === (field !== null), {
    path: ["field"],
    message: "required",
  });
export type ScriptInput = z.infer<typeof scriptInputSchema>;

/** Why an event ended early; the interface has a sentence for each. */
export const SCRIPT_FAILURES = ["error", "syntax", "time", "flood", "start", "files"] as const;
export type ScriptFailureReason = (typeof SCRIPT_FAILURES)[number];
export const failureSchema = z.object({
  reason: z.enum(SCRIPT_FAILURES),
  message: z.string().max(CLIENT_CODE_LIMITS.textLength),
  line: z.number().int().positive().nullable(),
});
export type ScriptFailure = z.infer<typeof failureSchema>;

export const resourceInputSchema = z.object({
  name: z.string().trim().min(1, "required").max(100),
  description: z.string().trim().max(1000),
});
export type ResourceInput = z.infer<typeof resourceInputSchema>;
export interface StaticResource extends ResourceInput {
  id: string;
  fileName: string;
  size: number;
  version: number;
  revision: number;
  /** Names of the scripts that load it. */
  usedBy: string[];
  updatedBy: string;
  updatedAt: string;
}

export const WIDGET_KINDS = [
  "web_tab",
  "related_list",
  "button",
  "home",
  "wizard",
  "blueprint",
] as const;
export type WidgetType = (typeof WIDGET_KINDS)[number];
export const ON_RECORDS: readonly WidgetType[] = ["related_list", "button"];

/** `https://host` or `https://*.host`, and http for this computer only. */
const HOST =
  /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$|^http:\/\/localhost(:\d{1,5})?$/;
const isAddress = (text: string) => {
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const url = new URL(text);
  return !url.username && !url.password;
};
export const widgetInputSchema = z
  .object({
    name: z.string().trim().min(1, "required").max(100),
    description: z.string().trim().max(1000),
    type: z.enum(WIDGET_KINDS),
    module: z.string().min(1, "required").max(100).nullable(),
    hosting: z.enum(["internal", "external"]),
    /** The first page: a path in the package, or a whole address. */
    page: z.string().trim().min(1, "required").max(2000),
    /** Addresses outside a packed widget may load from and send to. */
    hosts: z
      .array(z.string().trim().toLowerCase().regex(HOST, "invalid"))
      .max(CLIENT_CODE_LIMITS.widgetHosts)
      .default([]),
  })
  .refine(({ type, module }) => ON_RECORDS.includes(type) === (module !== null), {
    path: ["module"],
    message: "required",
  })
  .refine(({ hosting, page }) => hosting === "internal" || isAddress(page), {
    path: ["page"],
    message: "invalid",
  });
export type WidgetInput = z.infer<typeof widgetInputSchema>;
export interface Widget extends WidgetInput {
  id: string;
  active: boolean;
  version: number;
  revision: number;
  /** Names of the web tabs that show it. */
  usedBy: string[];
  updatedBy: string;
  updatedAt: string;
}
export type OfferedWidget = Pick<Widget, "id" | "name" | "description" | "type">;

export interface ClientScript extends ScriptInput {
  id: string;
  active: boolean;
  version: number;
  revision: number;
  lastFailure: (ScriptFailure & { at: string; userId: string }) | null;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}
export interface CodeVersion {
  version: number;
  savedBy: string;
  savedAt: string;
  restoredFrom: number | null;
}
/** A script as the page that runs it gets it. */
export type PageScript = Pick<
  ClientScript,
  "id" | "name" | "event" | "field" | "code" | "version"
> & { resources: { id: string; name: string; version: number }[] };
