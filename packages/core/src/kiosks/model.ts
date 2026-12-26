import { z } from "zod";
import {
  automationModuleSchema,
  criteriaSchema,
  fieldUpdateValueSchema,
  isRuleWritable,
} from "../automation/model";
import { type FunctionArgument, MAX_ARGUMENTS } from "../functions/model";
import type { FieldDataType, FieldDefinition, FieldValue } from "../records/contract";
import { isFileField, MAX_FIELD_FILES } from "../records/files";

/**
 * A kiosk leads a person through screens, decisions and actions joined by lines. This file is
 * shared with the browser.
 */
export const KIOSK_LIMITS = {
  kiosks: 200,
  name: 100,
  elements: 100,
  buttons: 4,
  inputs: 20,
  items: 40,
  branches: 10,
  fields: 50,
  /** Records one list shows and one action changes. */
  records: 100,
  /** Loops inside each other. */
  nesting: 2,
  /** Rounds of all loops of one run together. */
  rounds: 100,
} as const;

/** Ids stand in references and texts (`${input.input2}`), so they are short words. */
const id = z.string().regex(/^[a-z][a-z0-9]{0,31}$/);
const place = z.number().finite().min(-10_000).max(20_000);
/** Empty in an unfinished draft; publishing asks for it, as for every other missing part. */
const name = z.string().trim().max(80);
const fieldName = z.string().min(1).max(100);
/** What a value comes from: see `kioskReferences`. */
const reference = z.string().regex(/^[\w.]{0,200}$/);
/** Null ends the kiosk. */
const next = id.nullable();

export const kioskValueSchema = z.discriminatedUnion("kind", [
  /** A text can hold references: `Call ${current.Last_Name}`. */
  z.object({ kind: z.literal("fixed"), value: fieldUpdateValueSchema }),
  z.object({ kind: z.literal("ref"), ref: reference }),
  /** So many days from the day of the run. */
  z.object({ kind: z.literal("days"), days: z.number().int().min(-3650).max(3650) }),
]);

export const INPUT_TYPES = [
  "text",
  "textarea",
  "phone",
  "integer",
  "currency",
  "boolean",
  "email",
  "date",
  "datetime",
  "picklist",
  "multiselectpicklist",
  "ownerlookup",
  "double",
  "percent",
  "website",
  "file",
] as const;
export type KioskInputType = (typeof INPUT_TYPES)[number];

/** Summary of a function a kiosk action may run, shared with the browser. */
export interface KioskFunctionInfo {
  id: string;
  name: string;
  arguments: readonly FunctionArgument[];
  /** False when disabled; omitted or true means enabled. */
  enabled?: boolean;
}

const itemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), id, text: z.string().trim().max(4000) }),
  z.object({
    kind: z.literal("input"),
    id,
    label: name,
    type: z.enum(INPUT_TYPES),
    required: z.boolean(),
    readOnly: z.boolean(),
    tooltip: z.string().trim().max(255),
    options: z.array(z.string().trim().min(1).max(120)).max(200),
    value: kioskValueSchema.nullable(),
    /** For a file input: optional module file/image field it inherits type and limit from. */
    bind: z.object({ module: automationModuleSchema, field: fieldName }).nullable().optional(),
  }),
  /** Fields of the record the kiosk opened on, or of one it created. */
  z.object({
    kind: z.literal("details"),
    id,
    of: reference,
    fields: z.array(fieldName).max(KIOSK_LIMITS.fields),
  }),
  z.object({
    kind: z.literal("records"),
    id,
    label: name,
    module: automationModuleSchema,
    /** Values can hold references. */
    criteria: criteriaSchema.nullable(),
    columns: z.array(fieldName).max(10),
    choose: z.enum(["none", "one", "many"]),
    required: z.boolean(),
  }),
]);

const buttonSchema = z.object({
  id,
  label: z.string().trim().max(40),
  style: z.enum(["primary", "secondary"]),
  next,
});

const setFieldSchema = z.object({ field: fieldName, value: kioskValueSchema });
const setFields = z.array(setFieldSchema).max(KIOSK_LIMITS.fields);
const tags = z.array(z.string().trim().min(1).max(25)).max(10);

export const kioskActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("update"), target: reference, fields: setFields }),
  z.object({ kind: z.literal("owner"), target: reference, to: kioskValueSchema }),
  z.object({ kind: z.literal("add_tags"), target: reference, tags }),
  z.object({ kind: z.literal("remove_tags"), target: reference, tags }),
  z.object({
    kind: z.literal("note"),
    target: reference,
    title: z.string().trim().max(120),
    text: z.string().trim().max(4000),
  }),
  z.object({
    kind: z.literal("create"),
    module: automationModuleSchema,
    fields: setFields,
    /** For an activity: the record it belongs to. */
    parent: reference.nullable(),
  }),
  /** The person fills in the module's short form, which begins with these values. */
  z.object({ kind: z.literal("form"), module: automationModuleSchema, fields: setFields }),
  z.object({
    kind: z.literal("webhook"),
    method: z.enum(["POST", "PUT", "GET"]),
    url: z.string().trim().max(2000),
    values: z.array(reference).max(50),
  }),
  z.object({
    kind: z.literal("function"),
    functionId: z.string().max(64),
    arguments: z
      .array(
        z.object({
          name: z.string().min(1).max(50),
          from: z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("value"), value: z.json() }),
            z.object({ kind: z.literal("ref"), ref: reference }),
            z.object({ kind: z.literal("record"), target: reference }),
          ]),
        }),
      )
      .max(MAX_ARGUMENTS),
    wait: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal("convert"),
    target: reference,
    /** Owner for created records; null keeps the lead's owner. */
    owner: kioskValueSchema.nullable(),
    /** Null creates no deal. */
    deal: z
      .object({
        module: z.literal("Deals"),
        fields: z.object({
          Deal_Name: kioskValueSchema,
          Closing_Date: kioskValueSchema,
          Stage: kioskValueSchema,
          Pipeline: kioskValueSchema.nullable().optional(),
        }),
      })
      .nullable(),
  }),
  z.object({ kind: z.literal("open_record"), target: reference }),
  z.object({
    kind: z.literal("open_link"),
    label: z.string().trim().max(80),
    url: z.string().trim().max(2000),
  }),
]);

export const kioskElementSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("screen"),
    id,
    name,
    x: place,
    y: place,
    items: z.array(itemSchema).max(KIOSK_LIMITS.items),
    buttons: z.array(buttonSchema).max(KIOSK_LIMITS.buttons),
  }),
  z.object({
    kind: z.literal("decision"),
    id,
    name,
    x: place,
    y: place,
    /** The first one that is met is taken. */
    branches: z
      .array(z.object({ id, label: name, criteria: criteriaSchema.nullable(), next }))
      .max(KIOSK_LIMITS.branches),
    otherwise: next,
  }),
  z.object({
    kind: z.literal("action"),
    id,
    name,
    x: place,
    y: place,
    action: kioskActionSchema,
    next,
    /** Where a failed action leads; null stops the run and says what was done. */
    failure: z.object({ next }).nullable(),
  }),
  z.object({
    kind: z.literal("loop"),
    id,
    name,
    x: place,
    y: place,
    times: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("fixed"), count: z.number().int().min(2).max(100) }),
      z.object({ kind: z.literal("value"), ref: reference }),
      /** Once per record of a list; `loop.<id>` is then the record of the round. */
      z.object({ kind: z.literal("records"), item: id }),
    ]),
    /** First element of a round; the round ends where a line leads back to the loop. */
    body: next,
    next,
  }),
]);

export const kioskDefinitionSchema = z.object({
  start: next,
  elements: z.array(kioskElementSchema).max(KIOSK_LIMITS.elements),
});

export const API_NAME = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;
export const kioskHeadSchema = z.object({
  name: z.string().trim().min(1).max(KIOSK_LIMITS.name),
  description: z.string().trim().max(1000),
});
export const createKioskSchema = kioskHeadSchema.extend({
  apiName: z.string().trim().regex(API_NAME),
  /** Null: the kiosk belongs to no record. */
  module: automationModuleSchema.nullable(),
});

export type KioskValue = z.infer<typeof kioskValueSchema>;
export type KioskItem = z.infer<typeof itemSchema>;
export type KioskInput = Extract<KioskItem, { kind: "input" }>;
export type KioskRecords = Extract<KioskItem, { kind: "records" }>;
export type KioskButton = z.infer<typeof buttonSchema>;
export type KioskAction = z.infer<typeof kioskActionSchema>;
export type KioskElement = z.infer<typeof kioskElementSchema>;
export type KioskElementOf<K extends KioskElement["kind"]> = Extract<KioskElement, { kind: K }>;
export type KioskDefinition = z.infer<typeof kioskDefinitionSchema>;
export type KioskHead = z.infer<typeof kioskHeadSchema>;
export type CreateKioskInput = z.infer<typeof createKioskSchema>;

export type KioskStatus = "draft" | "active" | "inactive";
export interface Kiosk extends CreateKioskInput {
  id: string;
  enabled: boolean;
  draft: KioskDefinition | null;
  published: KioskDefinition | null;
  version: number;
  revision: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}
export const kioskStatus = (kiosk: Pick<Kiosk, "published" | "enabled">): KioskStatus =>
  !kiosk.published ? "draft" : kiosk.enabled ? "active" : "inactive";

export const placeInputSchema = z.object({
  kind: z.enum(["home", "record"]),
  title: z.string().trim().min(1).max(100),
  /** Administrators see every place and need not be listed. */
  profileIds: z.array(z.uuid()).max(500),
});
export type KioskPlaceInput = z.infer<typeof placeInputSchema>;
export interface KioskPlace {
  id: string;
  kioskId: string;
  kind: "home" | "record" | "button";
  target: string;
  title: string;
  profileIds: readonly string[];
}
/** Somewhere a kiosk opens from; a blueprint names its transition. */
export interface KioskUse {
  kind: KioskPlace["kind"] | "blueprint";
  title: string;
}

export const emptyKiosk = (): KioskDefinition => ({ start: null, elements: [] });

/** "Deneme Ekranı 1" becomes "Deneme_Ekran_1": letters without their marks, words joined. */
export function apiNameOf(text: string): string {
  const plain = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^[^A-Za-z]+|_+$/g, "");
  return plain.slice(0, 50).replace(/_+$/, "");
}

/** Every line that leaves an element, in the order it is shown. */
export interface Outlet {
  /** Unique within the element: a button's or branch's id, or the kind of the line. */
  id: string;
  to: string | null;
}
export function outletsOf(element: KioskElement): Outlet[] {
  switch (element.kind) {
    case "screen":
      return element.buttons.map((button) => ({ id: button.id, to: button.next }));
    case "decision":
      return [
        ...element.branches.map((branch) => ({ id: branch.id, to: branch.next })),
        { id: "otherwise", to: element.otherwise },
      ];
    case "action":
      return [
        { id: "next", to: element.next },
        ...(element.failure ? [{ id: "failure", to: element.failure.next }] : []),
      ];
    case "loop":
      return [
        { id: "body", to: element.body },
        { id: "next", to: element.next },
      ];
  }
}

export function withOutlet(element: KioskElement, outlet: string, to: string | null): KioskElement {
  switch (element.kind) {
    case "screen":
      return {
        ...element,
        buttons: element.buttons.map((item) => (item.id === outlet ? { ...item, next: to } : item)),
      };
    case "decision":
      return outlet === "otherwise"
        ? { ...element, otherwise: to }
        : {
            ...element,
            branches: element.branches.map((item) =>
              item.id === outlet ? { ...item, next: to } : item,
            ),
          };
    case "action":
      return outlet === "failure"
        ? { ...element, failure: { next: to } }
        : { ...element, next: to };
    case "loop":
      return outlet === "body" ? { ...element, body: to } : { ...element, next: to };
  }
}

/** Elements a round of the loop can pass through before it comes back. */
export function loopBody(
  definition: KioskDefinition,
  loop: KioskElementOf<"loop">,
): ReadonlySet<string> {
  const elements = new Map(definition.elements.map((element) => [element.id, element]));
  const reach = (from: string | null) => {
    const seen = new Set<string>();
    const open = [from];
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      if (!at || at === loop.id || seen.has(at)) continue;
      const element = elements.get(at);
      if (!element) continue;
      seen.add(at);
      open.push(...outletsOf(element).map(({ to }) => to));
    }
    return seen;
  };
  const inside = reach(loop.body);
  return new Set(
    [...inside].filter((id) =>
      [id, ...reach(id)].some((at) => {
        const element = elements.get(at);
        return element && outletsOf(element).some(({ to }) => to === loop.id);
      }),
    ),
  );
}

/** The input as a field, so the record form's controls and checks serve it. */
export function inputField(
  input: KioskInput,
  apiName = input.id,
  fieldsOf?: FieldsOf,
): FieldDefinition {
  if (input.type === "file") {
    const bound =
      input.bind && fieldsOf
        ? fieldsOf(input.bind.module).find(({ apiName: name }) => name === input.bind?.field)
        : undefined;
    const dataType: FieldDataType = bound && isFileField(bound) ? bound.dataType : "fileupload";
    const maxFiles =
      bound && isFileField(bound)
        ? Math.min(MAX_FIELD_FILES, bound.upload?.maxFiles ?? 1)
        : MAX_FIELD_FILES;
    return {
      apiName,
      label: input.label,
      dataType,
      required: input.required,
      readOnly: input.readOnly,
      unique: false,
      massUpdate: false,
      custom: true,
      views: { view: true, create: true, edit: true, quickCreate: true },
      upload: { maxFiles },
      ...(input.tooltip ? { tooltip: input.tooltip } : {}),
    };
  }
  const type: FieldDataType = input.type === "percent" ? "double" : input.type;
  const chosen = input.type === "picklist" || input.type === "multiselectpicklist";
  return {
    apiName,
    label: input.label,
    dataType: type,
    required: input.required,
    readOnly: input.readOnly,
    unique: false,
    massUpdate: false,
    custom: true,
    views: { view: true, create: true, edit: true, quickCreate: true },
    ...(input.type === "percent" ? { percent: true as const } : {}),
    ...(input.type === "multiselectpicklist" ? { acceptsJsonArray: true } : {}),
    ...(input.type === "text" ? { maxLength: 255 } : {}),
    ...(input.type === "textarea" ? { maxLength: 32_000 } : {}),
    ...(input.tooltip ? { tooltip: input.tooltip } : {}),
    ...(chosen
      ? { picklist: input.options.map((o) => ({ displayValue: o, storedValue: o })) }
      : {}),
  };
}

/** The modules a kiosk works with. */
export function kioskModules({ elements }: KioskDefinition, module: string | null): string[] {
  const names = new Set(module ? [module] : []);
  for (const element of elements) {
    if (element.kind === "screen")
      for (const item of element.items) {
        if (item.kind === "records") names.add(item.module);
        if (item.kind === "input" && item.bind) names.add(item.bind.module);
      }
    if (element.kind === "action") {
      if ("module" in element.action) names.add(element.action.module);
      if (element.action.kind === "convert") {
        names.add("Leads");
        names.add("Contacts");
        names.add("Accounts");
        if (element.action.deal) names.add("Deals");
      }
    }
  }
  return [...names];
}

export type FieldsOf = (module: string) => readonly FieldDefinition[];

/** Names of the parts of a reference; the screens give them in the interface language. */
export interface ReferenceTexts {
  current: string;
  userId: string;
  userName: string;
  userEmail: string;
  organization: string;
  count: string;
  round: string;
  contact?: string;
  account?: string;
  deal?: string;
  functionResult?: string;
}
const NO_TEXTS: ReferenceTexts = {
  current: "",
  userId: "",
  userName: "",
  userEmail: "",
  organization: "",
  count: "",
  round: "",
};
export const plainField = (
  apiName: string,
  label: string,
  dataType: FieldDataType,
): FieldDefinition => ({
  apiName,
  label,
  dataType,
  required: false,
  readOnly: true,
  unique: false,
  massUpdate: false,
  custom: true,
  views: { view: true, create: false, edit: false, quickCreate: false },
});
const REFERABLE = new Set<FieldDataType>([
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "picklist",
  "integer",
  "currency",
  "boolean",
  "date",
  "datetime",
  "double",
  "bigint",
  "lookup",
  "ownerlookup",
  "multiselectpicklist",
  "autonumber",
  "fileupload",
  "imageupload",
]);
export const isReferable = (field: FieldDefinition) => REFERABLE.has(field.dataType);

/** One record a reference can start from; `many` when it stands for several. */
export interface RecordSource {
  ref: string;
  label: string;
  module: string;
  many: boolean;
}

export function recordSources(
  definition: KioskDefinition,
  module: string | null,
  texts: Pick<ReferenceTexts, "current" | "contact" | "account" | "deal"> = NO_TEXTS,
): RecordSource[] {
  const lists = new Map<string, KioskRecords>();
  for (const element of definition.elements)
    if (element.kind === "screen")
      for (const item of element.items) if (item.kind === "records") lists.set(item.id, item);
  return [
    ...(module ? [{ ref: "current", label: texts.current, module, many: false }] : []),
    ...[...lists.values()].map((item) => ({
      ref: `records.${item.id}`,
      label: item.label,
      module: item.module,
      many: item.choose !== "one",
    })),
    ...definition.elements.flatMap((element): RecordSource[] => {
      if (element.kind === "action") {
        const { action } = element;
        if (action.kind === "create" || action.kind === "form")
          return [
            {
              ref: `created.${element.id}`,
              label: element.name,
              module: action.module,
              many: false,
            },
          ];
        if (action.kind === "convert")
          return [
            {
              ref: `created.${element.id}_contact`,
              label: texts.contact ? `${element.name} (${texts.contact})` : element.name,
              module: "Contacts",
              many: false,
            },
            {
              ref: `created.${element.id}_account`,
              label: texts.account ? `${element.name} (${texts.account})` : element.name,
              module: "Accounts",
              many: false,
            },
            ...(action.deal
              ? [
                  {
                    ref: `created.${element.id}_deal`,
                    label: texts.deal ? `${element.name} (${texts.deal})` : element.name,
                    module: "Deals",
                    many: false,
                  },
                ]
              : []),
          ];
        return [];
      }
      if (element.kind !== "loop" || element.times.kind !== "records") return [];
      const list = lists.get(element.times.item);
      return list
        ? [{ ref: `loop.${element.id}`, label: element.name, module: list.module, many: false }]
        : [];
    }),
  ];
}

/** Every value a condition, an action or a text can use, as a field named by its reference. */
export function kioskReferences(
  definition: KioskDefinition,
  module: string | null,
  fieldsOf: FieldsOf,
  texts: ReferenceTexts = NO_TEXTS,
): FieldDefinition[] {
  const screens = definition.elements.filter((element) => element.kind === "screen");
  const items = screens.flatMap((screen) => screen.items);
  return [
    ...items.flatMap((item) =>
      item.kind === "input"
        ? [{ ...inputField(item, `input.${item.id}`, fieldsOf), required: false, readOnly: true }]
        : [],
    ),
    ...recordSources(definition, module, texts).flatMap((source) =>
      source.many
        ? []
        : fieldsOf(source.module)
            .filter(isReferable)
            .map((field) => ({
              ...field,
              apiName: `${source.ref}.${field.apiName}`,
              label: `${source.label}: ${field.label}`,
              required: false,
              custom: true,
            })),
    ),
    ...items.flatMap((item) =>
      item.kind === "records"
        ? [plainField(`records.${item.id}.count`, `${item.label}: ${texts.count}`, "integer")]
        : [],
    ),
    ...definition.elements.flatMap((element) =>
      element.kind === "loop"
        ? [plainField(`loop.${element.id}.round`, `${element.name}: ${texts.round}`, "integer")]
        : element.kind === "action" && element.action.kind === "function" && element.action.wait
          ? [
              plainField(
                `function.${element.id}`,
                texts.functionResult ? `${element.name}: ${texts.functionResult}` : element.name,
                "text",
              ),
            ]
          : [],
    ),
    plainField("user.id", texts.userId, "ownerlookup"),
    plainField("user.name", texts.userName, "text"),
    plainField("user.email", texts.userEmail, "email"),
    plainField("organization.name", texts.organization, "text"),
  ];
}

/** Fields whose value may hold references. */
export const TEXTS = new Set(["text", "textarea", "email", "phone", "website"]);
const NUMBERS = new Set(["integer", "currency", "double", "bigint"]);
const FUNCTION_TARGETS = new Set<FieldDataType>([
  "text",
  "textarea",
  "email",
  "phone",
  "website",
  "integer",
  "currency",
  "double",
  "bigint",
  "boolean",
  "date",
  "datetime",
  "picklist",
  "ownerlookup",
]);
/** Whether a value of one kind of field can be put into another. */
export function fits(from: FieldDefinition, to: FieldDefinition): boolean {
  if (isFileField(from) || isFileField(to)) return from.dataType === to.dataType;
  if (from.apiName.startsWith("function.")) return FUNCTION_TARGETS.has(to.dataType);
  if (TEXTS.has(to.dataType)) return true;
  if (NUMBERS.has(to.dataType)) return NUMBERS.has(from.dataType);
  if (to.dataType === "date" || to.dataType === "datetime")
    return from.dataType === "date" || from.dataType === "datetime";
  if (to.dataType === "picklist") return from.dataType === "picklist" || TEXTS.has(from.dataType);
  return from.dataType === to.dataType;
}

/** References written inside a text. */
export const tokensIn = (text: string): string[] =>
  [...text.matchAll(/\$\{([\w.]+)\}/g)].map((match) => match[1] as string);

/** Fields a kiosk may set. The rest is worked out, set by the system or edited in its own form. */
export const isKioskWritable = (field: FieldDefinition): boolean =>
  (isRuleWritable(field) ||
    (field.dataType === "lookup" && !field.readOnly && !field.acceptsJsonArray) ||
    (isFileField(field) && !field.readOnly && field.views.edit)) &&
  !["Tag", "Currency", "Exchange_Rate"].includes(field.apiName);

/** The module's short form: what a new record needs, and what its quick form shows. */
export const formFields = (fields: readonly FieldDefinition[]): FieldDefinition[] =>
  fields.filter(
    (field) =>
      isKioskWritable(field) && field.views.create && (field.required || field.views.quickCreate),
  );

export const isEmptyInput = (value: FieldValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && !value.trim()) ||
  (Array.isArray(value) && value.length === 0);
