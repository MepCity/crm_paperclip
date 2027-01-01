"use client";

import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useUtilityLabel } from "@/i18n/utility-labels";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { ImportDetails } from "./import-details";
import {
  displayStatus,
  IMPORT_STATUS_KEYS,
  type ImportHistoryProps,
  type ImportJob,
  type ImportTab,
  reasonMessage,
  TRANSFER_MODULES,
} from "./types";
import { UndoImportDialog } from "./undo-import-dialog";

const STATUS_VARIANT = {
  running: "neutral",
  completed: "success",
  completed_with_warnings: "success",
  completed_with_errors: "warning",
  failed: "danger",
  undone: "neutral",
} as const;

export function ImportHistory({
  tab: first = "import",
  jobs,
  loading,
  loadUndo,
  onUndo,
  canUndo,
  moduleLabel,
  importHref,
  canImport = () => true,
  loadRefused,
}: ImportHistoryProps) {
  const copy = useUtilityLabel();
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const [tab, setTab] = useState<ImportTab>(first);
  const modules = useWithMadeModules(TRANSFER_MODULES).filter(canImport);
  const [choosing, setChoosing] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const details = jobs.find((j) => j.id === detailsId);
  const undoing = jobs.find((j) => j.id === undoId);

  if (loading) return <Skeleton variant="block" animate={false} />;

  const showUndo = (j: ImportJob) => j.undoable && canUndo(j) && j.counts.created > 0;

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface">
      <div role="tablist" className="flex gap-6 border-b border-border px-6">
        {[
          { id: "import" as const, label: t("records.utilities.importTab") },
          { id: "history" as const, label: t("records.utilities.importHistory") },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`py-4 ${tab === item.id ? "border-b-2 border-primary font-semibold" : "text-text-muted"}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === "import" ? (
        <div role="tabpanel" className="px-6 py-4">
          <h2 className="sr-only">{t("records.utilities.moveTitle")}</h2>
          <p className="max-w-3xl text-(length:--text-settings-body) text-text-muted">
            {t("records.utilities.moveText")}
          </p>
          <h3 className="sr-only">{t("records.utilities.moveFrom")}</h3>
          {/* Moving straight out of another CRM needs an account there; a file from any does not. */}
          <ul className="mt-6 flex flex-wrap gap-(--size-settings-migration-gap)">
            <li>
              <button
                type="button"
                aria-expanded={choosing}
                onClick={() => setChoosing(!choosing)}
                className="group flex w-(--size-settings-migration-tile) max-w-full cursor-pointer flex-col items-center gap-2 rounded-(--radius-settings-card) text-center text-(length:--text-settings-body) text-text focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                <span className="flex aspect-square w-full items-center justify-center rounded-(--radius-settings-card) border border-border bg-surface text-primary-hover group-hover:bg-surface-hover group-aria-expanded:border-primary">
                  <Icons.grid className="size-8" aria-hidden="true" />
                </span>
                {t("records.utilities.otherCrm")}
              </button>
            </li>
          </ul>
          {choosing && (
            <section className="mt-6">
              <h3 className="mb-4 font-semibold">{t("records.utilities.chooseImportModule")}</h3>
              <ul className="space-y-3">
                {modules.map((module) => (
                  <li key={module}>
                    {importHref ? (
                      <a href={importHref(module)} className="text-primary">
                        {moduleLabel(module)}
                      </a>
                    ) : (
                      moduleLabel(module)
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : (
        <div role="tabpanel">
          {jobs.length === 0 ? (
            <p className="border border-border bg-surface-muted/30 py-6 text-center text-text-muted">
              {t("records.utilities.importsEmpty")}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <tr>
                  <TableHead>{copy("Module")}</TableHead>
                  <TableHead>{copy("File Name")}</TableHead>
                  <TableHead>{copy("Imported By")}</TableHead>
                  <TableHead>{copy("Imported Time")}</TableHead>
                  <TableHead>{copy("Added")}</TableHead>
                  <TableHead>{copy("Updated")}</TableHead>
                  <TableHead>{copy("Skipped")}</TableHead>
                  <TableHead>{t("records.transfer.countFailed")}</TableHead>
                  <TableHead>{copy("Status")}</TableHead>
                  <TableHead>{copy("Actions")}</TableHead>
                </tr>
              </TableHeader>
              <TableBody columnCount={10} emptyMessage={copy("No imports in the last 7 days.")}>
                {jobs.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell>{moduleLabel(j.module)}</TableCell>
                    <TableCell>{j.fileName}</TableCell>
                    <TableCell>{j.createdBy.name}</TableCell>
                    <TableCell>{formatDateTime(j.createdAt, orgFormat)}</TableCell>
                    <TableCell>{j.counts.created}</TableCell>
                    <TableCell>{j.counts.updated}</TableCell>
                    <TableCell>{j.counts.skipped}</TableCell>
                    <TableCell>{j.counts.errors}</TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[displayStatus(j)]}>
                        {t(IMPORT_STATUS_KEYS[displayStatus(j)])}
                      </Badge>
                      {j.code ? (
                        <span className="ml-2 text-text-muted">{reasonMessage(j.code, t)}</span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        {j.status === "running" ? null : (
                          <Button
                            variant="secondary"
                            size="record"
                            onPress={() => setDetailsId(j.id)}
                          >
                            {copy("View Details")}
                          </Button>
                        )}
                        {showUndo(j) ? (
                          <Button variant="secondary" size="record" onPress={() => setUndoId(j.id)}>
                            {copy("Undo Import")}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      )}
      {details ? (
        <ImportDetails
          job={details}
          isOpen
          onOpenChange={(o) => !o && setDetailsId(null)}
          loadRefused={loadRefused}
        />
      ) : null}
      {undoing ? (
        <UndoImportDialog
          load={() => loadUndo(undoing)}
          isOpen
          onOpenChange={(o) => !o && setUndoId(null)}
          onConfirm={(confirmed) => onUndo(undoing, confirmed)}
        />
      ) : null}
    </div>
  );
}
