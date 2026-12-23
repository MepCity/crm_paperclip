"use client";

import { formatDateTime } from "@crm/core/format";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import {
  type ExportHistoryProps,
  type ExportJob,
  LOST_FILE_KEYS,
  reasonMessage,
  TRANSFER_MODULES,
} from "./types";

const STATUS_VARIANT = { running: "neutral", completed: "success", failed: "danger" } as const;
const STATUS_KEYS = {
  running: "records.transfer.statusRunning",
  completed: "records.transfer.statusCompleted",
  failed: "records.transfer.statusFailed",
} as const satisfies Record<ExportJob["status"], MessageKey>;

export function ExportHistory({
  jobs,
  loading,
  downloadHref,
  onRetry,
  moduleLabel,
  scopeLabel,
  canExport = () => true,
}: ExportHistoryProps) {
  const t = useUiTranslations();
  const orgFormat = useFormat();
  const [module, setModule] = useState<string>("all");
  const modules = useWithMadeModules(TRANSFER_MODULES);
  if (loading) return <Skeleton variant="block" />;

  const items = [
    { id: "all", name: t("records.transfer.exportAll") },
    ...modules.map((m) => ({ id: m as string, name: moduleLabel(m) })),
  ];
  const shown = module === "all" ? jobs : jobs.filter((j) => j.module === module);

  return (
    <div className="flex flex-col gap-2">
      <Select
        label={t("records.transfer.moduleLabel")}
        items={items}
        selectedKey={module}
        onSelectionChange={(k) => setModule(String(k))}
      >
        {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
      </Select>
      <Table>
        <TableHeader>
          <tr>
            <TableHead>{t("records.transfer.moduleLabel")}</TableHead>
            <TableHead>{t("records.transfer.exportColScope")}</TableHead>
            <TableHead>{t("records.transfer.exportColBy")}</TableHead>
            <TableHead>{t("records.transfer.exportColTime")}</TableHead>
            <TableHead>{t("records.transfer.exportColRecords")}</TableHead>
            <TableHead>{t("records.transfer.exportColStatus")}</TableHead>
            <TableHead>{t("records.transfer.exportColActions")}</TableHead>
          </tr>
        </TableHeader>
        <TableBody columnCount={7} emptyMessage={t("records.transfer.exportEmpty")}>
          {shown.map((j) => (
            <TableRow key={j.id}>
              <TableCell>{moduleLabel(j.module)}</TableCell>
              <TableCell>{scopeLabel(j)}</TableCell>
              <TableCell>{j.createdBy.name}</TableCell>
              <TableCell>{formatDateTime(j.createdAt, orgFormat)}</TableCell>
              <TableCell>{j.rowCount}</TableCell>
              <TableCell>
                <Badge variant={STATUS_VARIANT[j.status]}>{t(STATUS_KEYS[j.status])}</Badge>
                {j.status === "failed" ? (
                  <span className="ml-2 text-text-muted">{reasonMessage(j.code, t)}</span>
                ) : null}
              </TableCell>
              <TableCell>
                {j.status === "completed" && j.file !== "stored" && j.file !== "none" ? (
                  <span className="mr-2 text-text-muted">{t(LOST_FILE_KEYS[j.file])}</span>
                ) : null}
                {j.status === "running" || !canExport(j.module) ? null : j.status === "completed" &&
                  j.file === "stored" ? (
                  <a href={downloadHref(j)} download={j.fileName} className="text-link underline">
                    {t("records.transfer.download")}
                  </a>
                ) : (
                  <Button variant="secondary" size="record" onPress={() => onRetry(j)}>
                    {t(
                      j.status === "failed"
                        ? "records.transfer.retry"
                        : "records.transfer.exportAgain",
                    )}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-sm text-text-muted">{t("records.transfer.exportKept")}</p>
    </div>
  );
}
