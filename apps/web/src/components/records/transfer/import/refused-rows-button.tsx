"use client";

import { serializeCsv } from "@crm/core/transfer/csv";
import { fitsXlsx, serializeXlsx, XLSX_MIME } from "@crm/core/transfer/xlsx";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { downloadFile, fileBase, refusedRowsTable } from "./issues";
import type { ImportJob, RefusedRows } from "./types";

/** Downloads the skipped and failed rows as they stood in the file, each with its reason. */
export function RefusedRowsButton({
  job,
  load,
  size,
}: {
  job: ImportJob;
  size?: "record";
  load?: ((job: ImportJob) => Promise<RefusedRows>) | undefined;
}) {
  const t = useUiTranslations();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!job.refusedKept || !load) return null;
  return (
    <>
      {failed ? (
        <span role="alert" className="text-sm text-danger">
          {t("records.transfer.downloadFailed")}
        </span>
      ) : null}
      <Button
        variant="secondary"
        size={size}
        isDisabled={busy}
        onPress={async () => {
          setBusy(true);
          setFailed(false);
          try {
            const [headers = [], ...rows] = refusedRowsTable(await load(job), job, t);
            const table = [{ cells: headers, bold: true }, ...rows.map((cells) => ({ cells }))];
            const name = `${fileBase(job)}-${t("records.transfer.refusedSuffix")}`;
            // A spreadsheet keeps every value as a text, which a CSV file cannot promise. Only a
            // text that no cell can hold leaves the CSV file as the one that keeps it whole.
            if (fitsXlsx(table)) {
              const body = serializeXlsx(t("records.transfer.refusedSheet"), table);
              downloadFile(`${name}.xlsx`, new Blob([new Uint8Array(body)], { type: XLSX_MIME }));
            } else {
              const body = ["\ufeff", serializeCsv(headers, rows)];
              downloadFile(`${name}.csv`, new Blob(body, { type: "text/csv;charset=utf-8" }));
            }
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("records.transfer.downloadRefused")}
      </Button>
    </>
  );
}
