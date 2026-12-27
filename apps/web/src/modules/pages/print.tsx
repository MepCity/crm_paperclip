"use client";

import { useSearchParams } from "next/navigation";
import { ListPrintScreen } from "@/components/records/print/list-print-screen";
import { MailingLabelsScreen } from "@/components/records/print/mailing-labels-screen";
import { RecordPrintScreen } from "@/components/records/print/record-print-screen";
import { usePrintChoice } from "@/modules/canvas/print/print-choice";
import { usePageDefinition } from "../page-definition";
import type { ModuleScreenDefinition } from "../types";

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
  const asked = useSearchParams();
  const labels = asked?.get("labels") === "1";
  if (labels && !recordId)
    return <MailingLabelsScreen orgSlug={orgSlug} viewId={viewId} definition={definition} />;
  return (
    <PrintWithDesign
      orgSlug={orgSlug}
      viewId={viewId}
      recordId={recordId}
      definition={definition}
      withDesign={asked?.get("canvas") === "1"}
      pdf={asked?.get("pdf") === "1"}
    />
  );
}

function PrintWithDesign({
  orgSlug,
  viewId,
  recordId,
  definition,
  withDesign,
  pdf,
}: {
  orgSlug: string;
  viewId?: string;
  recordId?: string;
  definition: ModuleScreenDefinition;
  /** Opened with the first design instead of the standard page. */
  withDesign: boolean;
  pdf: boolean;
}) {
  const choice = usePrintChoice(orgSlug, definition.apiName, withDesign);
  return recordId ? (
    <RecordPrintScreen
      orgSlug={orgSlug}
      recordId={recordId}
      definition={definition}
      choice={choice}
      pdf={pdf}
    />
  ) : (
    <ListPrintScreen orgSlug={orgSlug} viewId={viewId} definition={definition} choice={choice} />
  );
}
