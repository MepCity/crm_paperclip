"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { downloadFile, refusedRowsFile } from "./issues";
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
  const format = useFormat();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState(0);
  if (!job.refusedKept || !load) return null;
  return (
    <>
      {failed ? (
        <span role="alert" className="text-sm text-danger">
          {t("records.transfer.downloadFailed")}
        </span>
      ) : null}
      {missing ? (
        <span role="status" className="text-sm">
          {t("records.transfer.refusedMissing", { count: missing })}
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
            const refused = await load(job);
            const { name, type, body } = refusedRowsFile(refused, job, t, format);
            downloadFile(name, new Blob([body], { type }));
            setMissing(refused.missing ?? 0);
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
