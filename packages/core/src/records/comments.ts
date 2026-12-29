import type { FieldDefinition, FieldValue, JsonValue } from "./contract";

/** One comment of a case or solution; `Comments` holds them, oldest first. */
export interface RecordComment {
  /** Id of the person who wrote it. */
  by: string | null;
  /** ISO instant. */
  at: string | null;
  text: string;
}

/**
 * A system field of any module, known by its name like `Tag` and `Owner`; stored layouts have no
 * other mark. A field that an administrator makes is never a list of texts.
 */
export const isCommentList = (
  field: Pick<FieldDefinition, "apiName" | "dataType" | "acceptsJsonArray">,
) => field.apiName === "Comments" && field.dataType === "text" && field.acceptsJsonArray === true;

export function recordComments(value: FieldValue | undefined): RecordComment[] {
  if (!Array.isArray(value)) return [];
  const string = (item: unknown) => (typeof item === "string" ? item : null);
  return (value as readonly JsonValue[]).flatMap((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return [];
    const entry = item as Record<string, unknown>;
    const text = string(entry.comment_content);
    return text === null
      ? []
      : [{ by: string(entry.commented_by), at: string(entry.commented_time), text }];
  });
}

/** The words of all comments, for search, sorting, lists and files; null without comments. */
export const commentsText = (value: FieldValue | undefined): string | null =>
  recordComments(value)
    .map((comment) => comment.text)
    .join("\n") || null;
