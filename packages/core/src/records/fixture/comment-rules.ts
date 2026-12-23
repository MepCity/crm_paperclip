import type { FixtureModuleHooks } from "./hooks";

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
