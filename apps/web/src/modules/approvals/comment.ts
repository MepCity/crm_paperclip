import type { MessageKey, MessageValues } from "@/i18n/catalogs";

/**
 * The comment of an approval step as people read it. A submission nobody can decide carries a note
 * the server wrote (`resolution_error: …`); what a person typed stays as typed.
 */
export function approvalComment(
  comment: string,
  t: (key: MessageKey, values?: MessageValues) => string,
): string {
  const note = /^resolution_error: (.*)$/s.exec(comment)?.[1];
  if (note === undefined) return comment;
  const step = /^No approver could be resolved for step (\d+)\.$/.exec(note)?.[1];
  return step ? t("approvals.noApproverStep", { step }) : t("approvals.approverFailed");
}
