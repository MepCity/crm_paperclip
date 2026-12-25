"use client";

import { ListPrintScreen } from "@/components/records/print/list-print-screen";
import { RecordPrintScreen } from "@/components/records/print/record-print-screen";
import { usePageDefinition } from "../page-definition";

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
  return recordId ? (
    <RecordPrintScreen orgSlug={orgSlug} recordId={recordId} definition={definition} />
  ) : (
    <ListPrintScreen orgSlug={orgSlug} viewId={viewId} definition={definition} />
  );
}
