import type { FieldValue, JsonValue, RecordData } from "../contract";
import type { FixtureModuleHooks } from "./hooks";

/** Merged records keep everybody's comments, oldest first. Other modules have none. */
export function mergeComments(
  fields: Record<string, FieldValue>,
  group: readonly RecordData[],
): void {
  const at = (comment: JsonValue) => {
    const time =
      typeof comment === "object" && comment !== null && !Array.isArray(comment)
        ? (comment as Record<string, unknown>).commented_time
        : null;
    return typeof time === "string" ? Date.parse(time) || 0 : 0;
  };
  const comments = group.flatMap(({ fields: { Comments: own } }) =>
    Array.isArray(own) ? (own as readonly JsonValue[]) : [],
  );
  if (comments.length === 0) return;
  fields.Comments = comments.sort((a, b) => at(a) - at(b));
  fields.No_of_comments = comments.length;
}

/**
 * Cases and Solutions: what is written in Add Comment joins the read-only comments with its
 * author and time, and the entry field is empty again.
 */
export const applyCommentRules: NonNullable<FixtureModuleHooks["applyRules"]> = (fields, input) => {
  if (typeof input.Add_Comment !== "string") return;
  fields.Add_Comment = null;
  const text = input.Add_Comment.trim();
  if (!text) return;
  const comments = [
    ...(Array.isArray(fields.Comments) ? fields.Comments : []),
    {
      commented_by: fields.Modified_By ?? null,
      commented_time: fields.Modified_Time ?? null,
      comment_content: text,
    },
  ];
  fields.Comments = comments;
  fields.No_of_comments = comments.length;
};
