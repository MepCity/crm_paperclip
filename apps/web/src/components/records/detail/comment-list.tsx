import { type FormatOptions, formatDateTime } from "@crm/core/format";
import { type FieldValue, recordComments } from "@crm/core/records";

/** The comments of a case or solution, oldest first, each under its author and time. */
export function CommentList({
  value,
  ownerNames,
  format,
}: {
  value: FieldValue;
  ownerNames: Readonly<Record<string, string>>;
  format: FormatOptions;
}) {
  return (
    <ol className="detail-field-value flex flex-col gap-3">
      {recordComments(value).map((comment, index) => (
        // Comments are only ever added at the end.
        // biome-ignore lint/suspicious/noArrayIndexKey: the position is the comment's identity.
        <li key={index}>
          <span className="detail-audit-timestamp">
            {[
              comment.by && (ownerNames[comment.by] ?? comment.by),
              comment.at && formatDateTime(comment.at, format),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="block detail-multiline">{comment.text}</span>
        </li>
      ))}
    </ol>
  );
}
