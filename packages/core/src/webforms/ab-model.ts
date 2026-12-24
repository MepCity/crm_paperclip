import { z } from "zod";
import {
  addDays,
  isRecordDay,
  startOfZonedDay,
  zonedDateTime,
  zonedDateTimeToInstant,
} from "../format";
import type { WebformField, WebformStyle } from "./types";
import { webformFieldSchema, webformStyleSchema } from "./validation";

export { WEBFORM_FONTS, type WebformField, type WebformStyle } from "./types";

/** The rules of A/B tests of web forms (ADR 0060) that server and browser share. */

export const AB_STATUSES = [
  "draft",
  "scheduled",
  "running",
  "paused",
  "completed",
  "launched",
] as const;
export type AbStatus = (typeof AB_STATUSES)[number];

export const AB_MAX_VARIANTS = 10;
export const AB_MAX_MONTHS = 3;
export const AB_MAX_VISITORS = 1_000_000;
/** After the end, people who still have the form open may send it; then the winner is found. */
export const AB_GRACE_MS = 10 * 60_000;

export const AB_UNITS = ["day", "week", "month"] as const;
export type AbUnit = (typeof AB_UNITS)[number];
const day = z.string().refine(isRecordDay);
export const abEndingSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("duration"),
    count: z.number().int().min(1).max(100),
    unit: z.enum(AB_UNITS),
  }),
  /** The last day of the test, in the zone of the organization. */
  z.object({ kind: z.literal("date"), on: day }),
  z.object({ kind: z.literal("visitors"), count: z.number().int().min(1).max(AB_MAX_VISITORS) }),
]);
export type AbEnding = z.infer<typeof abEndingSchema>;

export interface AbDesign {
  fields: WebformField[];
  buttonLabel: string;
  style: WebformStyle;
}
export const abDesignSchema = z.object({
  fields: z.array(webformFieldSchema).min(1).max(200),
  buttonLabel: z.string().trim().min(1).max(80),
  style: webformStyleSchema,
});
const share = z.number().int().min(0).max(100);

export const createAbTestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  formId: z.string().uuid(),
});
export const saveAbTestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  samplePercent: z.number().int().min(1).max(100),
  originalShare: share,
  startOn: day.nullable(),
  ending: abEndingSchema,
  autoLaunch: z.boolean(),
  minConversion: z.number().int().min(1).max(100).nullable(),
  notify: z.boolean(),
  variants: z
    .array(abDesignSchema.extend({ name: z.string().trim().min(1).max(80), share }))
    .max(AB_MAX_VARIANTS),
});
export type SaveAbTest = z.input<typeof saveAbTestSchema>;

function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, dayOfMonth = 1] = date.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0));
  last.setUTCDate(Math.min(dayOfMonth, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}

/** When a test that starts at `start` ends; a number of visitors has the longest time there is. */
export function abEnd(
  ending: AbEnding,
  start: Date,
  timeZone: string,
): { at: Date; problem: "past" | "tooLong" | null } {
  const from = zonedDateTime(start, timeZone);
  // The same time of day, however often the clocks change in between.
  const on = (date: string) =>
    new Date(
      (zonedDateTimeToInstant(date, from.time, timeZone)?.getTime() ?? Number.NaN) +
        (start.getTime() % 60_000),
    );
  const longest = on(addMonths(from.date, AB_MAX_MONTHS));
  const at =
    ending.kind === "visitors"
      ? longest
      : ending.kind === "date"
        ? new Date(startOfZonedDay(addDays(ending.on, 1), timeZone))
        : on(
            ending.unit === "month"
              ? addMonths(from.date, ending.count)
              : addDays(from.date, ending.count * (ending.unit === "week" ? 7 : 1)),
          );
  return { at, problem: at <= start ? "past" : at > longest ? "tooLong" : null };
}

export interface AbCounts {
  visitors: number;
  /** Visitors who typed something. */
  started: number;
  /** Visitors who sent the form, each once. */
  submissions: number;
  /** Of these, those who filled every field. */
  complete: number;
  filled: Readonly<Record<string, number>>;
}

const compareRates = (a: number, ofA: number, b: number, ofB: number) =>
  // Whole numbers, so that equal rates are equal; nothing out of nothing counts as zero.
  a * (ofB || 1) - b * (ofA || 1);

/**
 * The better one first: conversion, then fewer people who gave up, then more complete submissions,
 * then the original (position 0) and the order of the variants.
 */
export function compareAb(
  a: AbCounts & { position: number },
  b: AbCounts & { position: number },
): number {
  return (
    compareRates(b.submissions, b.visitors, a.submissions, a.visitors) ||
    compareRates(a.started - a.submissions, a.started, b.started - b.submissions, b.started) ||
    compareRates(b.complete, b.submissions, a.complete, a.submissions) ||
    a.position - b.position
  );
}

/** The one that leads; nobody while nobody sent a form. */
export function abLeader<T extends AbCounts & { position: number }>(
  variants: readonly T[],
): T | null {
  const [first] = [...variants].sort(compareAb);
  return first?.submissions ? first : null;
}

const rate = (part: number, whole: number) => (whole ? part / whole : 0);
export interface AbRates {
  conversion: number;
  abandon: number;
  complete: number;
  /** Against the original; null when that has no conversions, or for the original itself. */
  improvement: number | null;
}
export function abRates(
  counts: AbCounts & { position: number },
  original: AbCounts | undefined,
): AbRates {
  const conversion = rate(counts.submissions, counts.visitors);
  const base = original ? rate(original.submissions, original.visitors) : 0;
  return {
    conversion,
    abandon: rate(counts.started - counts.submissions, counts.started),
    complete: rate(counts.complete, counts.submissions),
    improvement: counts.position === 0 || !base ? null : (conversion - base) / base,
  };
}

const FIELD_PARTS = ["label", "required", "helpText", "defaultValue"] as const;
const STYLE_PARTS = ["font", "background", "button"] as const;
export type AbChange =
  | { kind: "added" | "removed"; field: string; label: string }
  | { kind: (typeof FIELD_PARTS)[number]; field: string; label: string; to: string | boolean }
  | { kind: "order" }
  | { kind: "buttonLabel"; to: string }
  | { kind: "style"; part: (typeof STYLE_PARTS)[number]; to: string | null };

const named = (fields: readonly WebformField[]) =>
  new Map(fields.map((field) => [field.fieldApiName, field]));
const partOf = (field: WebformField, part: (typeof FIELD_PARTS)[number]) =>
  part === "required" ? field.required : String(field[part] ?? "");

/** What a variant does differently from the original. */
export function abChanges(original: AbDesign, variant: AbDesign): AbChange[] {
  const [before, after] = [named(original.fields), named(variant.fields)];
  const common = (fields: readonly WebformField[]) =>
    fields.map((f) => f.fieldApiName).filter((name) => before.has(name) && after.has(name));
  return [
    ...original.fields.flatMap(({ fieldApiName: field, label }): AbChange[] =>
      after.has(field) ? [] : [{ kind: "removed", field, label }],
    ),
    ...variant.fields.flatMap((next): AbChange[] => {
      const { fieldApiName: field, label } = next;
      const old = before.get(field);
      if (!old) return [{ kind: "added", field, label }];
      return FIELD_PARTS.flatMap((kind): AbChange[] =>
        partOf(old, kind) === partOf(next, kind)
          ? []
          : [{ kind, field, label: old.label, to: partOf(next, kind) }],
      );
    }),
    ...(common(original.fields).join() === common(variant.fields).join()
      ? []
      : [{ kind: "order" as const }]),
    ...(original.buttonLabel === variant.buttonLabel
      ? []
      : [{ kind: "buttonLabel" as const, to: variant.buttonLabel }]),
    ...STYLE_PARTS.flatMap((part): AbChange[] =>
      (original.style[part] ?? null) === (variant.style[part] ?? null)
        ? []
        : [{ kind: "style", part, to: variant.style[part] ?? null }],
    ),
  ];
}

/** The variant with one of its changes taken back. */
export function revertAbChange(original: AbDesign, variant: AbDesign, change: AbChange): AbDesign {
  switch (change.kind) {
    case "added":
      return {
        ...variant,
        fields: variant.fields.filter((f) => f.fieldApiName !== change.field),
      };
    case "removed": {
      const at = original.fields.findIndex((f) => f.fieldApiName === change.field);
      const field = original.fields[at];
      if (!field) return variant;
      return {
        ...variant,
        fields: [...variant.fields.slice(0, at), field, ...variant.fields.slice(at)],
      };
    }
    case "order": {
      const place = new Map(original.fields.map((f, index) => [f.fieldApiName, index]));
      const sorted = variant.fields
        .filter((f) => place.has(f.fieldApiName))
        .sort((a, b) => (place.get(a.fieldApiName) ?? 0) - (place.get(b.fieldApiName) ?? 0));
      return {
        ...variant,
        fields: variant.fields.map((f) => (place.has(f.fieldApiName) ? (sorted.shift() ?? f) : f)),
      };
    }
    case "buttonLabel":
      return { ...variant, buttonLabel: original.buttonLabel };
    case "style":
      return {
        ...variant,
        style: { ...variant.style, [change.part]: original.style[change.part] },
      };
    default: {
      const old = named(original.fields).get(change.field);
      return {
        ...variant,
        fields: variant.fields.map((f) =>
          old && f.fieldApiName === change.field ? { ...f, [change.kind]: old[change.kind] } : f,
        ),
      };
    }
  }
}

/**
 * Fields a variant has to keep as they are: hidden ones, whose values belong to every record of the
 * form, and boxes that must be ticked, because that is how a form asks for consent.
 */
export const abFixedField = (field: WebformField, dataType: string | undefined): boolean =>
  field.hidden || (field.required && dataType === "boolean");

export interface AbVariantView extends AbDesign, AbCounts {
  id: string;
  /** 0 is the original. */
  position: number;
  name: string;
  share: number;
  rates: AbRates;
}
export interface AbTestSummary {
  id: string;
  name: string;
  formId: string;
  formName: string;
  formActive: boolean;
  status: AbStatus;
  samplePercent: number;
  startOn: string | null;
  ending: AbEnding;
  autoLaunch: boolean;
  minConversion: number | null;
  notify: boolean;
  startAt: string | null;
  startedAt: string | null;
  startedBy: string | null;
  endAt: string | null;
  endedAt: string | null;
  endReason: "time" | "visitors" | "stopped" | null;
  pausedByForm: boolean;
  decidedAt: string | null;
  winnerId: string | null;
  launchedId: string | null;
  launchedAt: string | null;
  problem: "start" | "missed" | "launch" | "below_minimum" | null;
  createdAt: string;
  variantCount: number;
  /** The winner, or what was published. */
  result: Pick<AbVariantView, "position" | "name"> | null;
}
export interface AbTestView extends AbTestSummary {
  formModule: string;
  /** The published form as the variants are compared with it. */
  variants: AbVariantView[];
  leaderId: string | null;
}
