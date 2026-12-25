"use client";

import { useSearchParams } from "next/navigation";
import { ListPrintScreen } from "@/components/records/print/list-print-screen";
import { MailingLabelsScreen } from "@/components/records/print/mailing-labels-screen";
import { RecordPrintScreen } from "@/components/records/print/record-print-screen";
import { usePageDefinition } from "../page-definition";

/** A record, the table of a list, or the mailing labels of the records ticked in it. */
export function PrintPage({
  orgSlug,
  viewId,
  recordId,
}: {
  orgSlug: string;
  viewId?: string;
  /** Prints this record; the list without it. */
  recordId?: string;
}) {
  const definition = usePageDefinition();
  const labels = useSearchParams()?.get("labels") === "1";
  if (recordId)
    return <RecordPrintScreen orgSlug={orgSlug} recordId={recordId} definition={definition} />;
  const List = labels ? MailingLabelsScreen : ListPrintScreen;
  return <List orgSlug={orgSlug} viewId={viewId} definition={definition} />;
}
