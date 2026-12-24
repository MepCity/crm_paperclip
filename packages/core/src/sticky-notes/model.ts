import { z } from "zod";
import { htmlToPlainText } from "../mail/html-text";
import { escapeAttr, type HtmlPolicy, isSafeColor, rebuildHtml } from "../records/note-html";

/** Shared with the browser (ADR 0053). */
export const STICKY_NOTE_LIMITS = {
  notes: 20,
  /** Characters a person reads; the markup is not counted. */
  text: 2_000,
  html: 60_000,
  minWidth: 220,
  minHeight: 160,
  maxSize: 1_200,
  maxPlace: 10_000,
} as const;

export const STICKY_NOTE_COLORS = [
  "yellow",
  "orange",
  "pink",
  "purple",
  "blue",
  "green",
  "gray",
  "white",
] as const;
export type StickyNoteColor = (typeof STICKY_NOTE_COLORS)[number];

/** Text sizes with the value the browser's editor writes for them (`<font size>`). */
export const STICKY_NOTE_SIZES = { small: "2", normal: "3", large: "5", huge: "6" } as const;

export interface StickyNote {
  id: string;
  body: string;
  text: string;
  color: StickyNoteColor;
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
  /** The highest lies on top. */
  z: number;
  remindAt: string | null;
  /** When the reminder was given. */
  remindedAt: string | null;
  reminderSeen: boolean;
  /** Counts the changes of the text. */
  revision: number;
  updatedAt: string;
}

const styled = (style: string | undefined) => {
  const kept = (style ?? "").split(";").flatMap((part) => {
    const [name, value] = part.split(/:(.*)/s).map((text) => text?.trim() ?? "");
    return (name === "color" || name === "background-color") && isSafeColor(value ?? "")
      ? [`${name}: ${value}`]
      : [];
  });
  return kept.length ? ` style="${escapeAttr(kept.join("; "))}"` : "";
};
const SIZES: readonly string[] = Object.values(STICKY_NOTE_SIZES);
const POLICY: HtmlPolicy = {
  tags: new Set("p div br span b strong i em u s strike ul ol li font".split(" ")),
  empty: new Set(["br"]),
  rename: {},
  open(tag, attrs) {
    if (tag === "br") return "<br>";
    const size = attrs.get("size") ?? "";
    const color = attrs.get("color") ?? "";
    const font =
      tag === "font"
        ? `${SIZES.includes(size) ? ` size="${size}"` : ""}${isSafeColor(color) ? ` color="${escapeAttr(color)}"` : ""}`
        : "";
    return `<${tag}${font}${styled(attrs.get("style"))}>`;
  },
};
/** Keeps the formatting a note offers and nothing else; no links, images or scripts. */
export const sanitizeStickyNote = (html: string): string => rebuildHtml(html, POLICY);
export const stickyNoteText = (html: string): string => htmlToPlainText(html).trim();

const place = z.number().int().min(0).max(STICKY_NOTE_LIMITS.maxPlace);
const shape = {
  color: z.enum(STICKY_NOTE_COLORS),
  x: place,
  y: place,
  width: z.number().int().min(STICKY_NOTE_LIMITS.minWidth).max(STICKY_NOTE_LIMITS.maxSize),
  height: z.number().int().min(STICKY_NOTE_LIMITS.minHeight).max(STICKY_NOTE_LIMITS.maxSize),
};
export const newStickyNoteSchema = z.strictObject(shape);
export type NewStickyNote = z.infer<typeof newStickyNoteSchema>;

export const stickyNoteChangeSchema = z
  .strictObject({
    ...shape,
    body: z
      .string()
      .max(STICKY_NOTE_LIMITS.html)
      // The database keeps no NUL.
      .transform((text) => text.replaceAll("\0", "")),
    /** The revision the text was written on; needed with `body`. */
    revision: z.number().int().positive(),
    minimized: z.boolean(),
    /** Puts the note above the others. */
    front: z.literal(true),
    remindAt: z.iso.datetime({ offset: true }).nullable(),
    reminderSeen: z.literal(true),
  })
  .partial()
  .refine(({ body, revision }) => (body === undefined) === (revision === undefined), {
    path: ["revision"],
    message: "required",
  });
export type StickyNoteChange = z.input<typeof stickyNoteChangeSchema>;
