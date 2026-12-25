import { htmlToPlainText } from "@crm/core/mail/html-text";
import type { RecordData } from "@crm/core/records";
import type { ModuleScreenDefinition } from "./types";

export function formatModuleSearchSecondaryLine(
  record: RecordData,
  definition?: Pick<ModuleScreenDefinition, "search">,
): string | null {
  const keys = definition?.search?.secondaryFields;
  if (!keys?.length) return null;
  const values = keys
    .map((key) => record.fields[key])
    .filter((value): value is string => typeof value === "string" && value.length > 0);
  return values.length > 0 ? values.join(" · ") : null;
}

const DEFAULT_NOTE_EXCERPT_LENGTH = 140;

/** Plain-text excerpt of a note's HTML body for search result cards. */
export function formatNoteSearchExcerpt(
  content: unknown,
  maxLength = DEFAULT_NOTE_EXCERPT_LENGTH,
): string | null {
  if (typeof content !== "string") return null;
  const plain = htmlToPlainText(content, { maxLength }).replace(/\n+/g, " ").trim();
  return plain || null;
}
