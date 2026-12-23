"use client";

import type { AdminToolDeletion } from "@crm/core/data-admin";
import type { AdminTool } from "@crm/core/data-admin/unused";
import { formatDateTime } from "@crm/core/format";
import { useEffect, useState } from "react";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectItem } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { useToolText } from "./admin-tools-screen";
import { readDeletions } from "./tool-actions";

/** As many as the server sends at once. */
const SHOWN = 200;

export function DeletionHistory({
  orgSlug,
  tools,
}: {
  orgSlug: string;
  tools: readonly AdminTool[];
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const text = useToolText();
  const display = useMetadataDisplayAdapter();
  const [tool, setTool] = useState<AdminTool | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<{
    entries: AdminToolDeletion[];
    names: Record<string, string>;
  } | null>(null);

  useEffect(() => {
    let current = true;
    void readDeletions(orgSlug, { tool, from, to })
      .catch(() => null)
      .then((answer) => {
        if (!current) return;
        if (answer?.status === "success") {
          setData(answer);
          setError(null);
        } else setError(answer?.message ?? t("common.error"));
      });
    return () => {
      current = false;
    };
  }, [orgSlug, tool, from, to, t]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-64">
          <Select
            label={t("dataAdmin.tools.feature")}
            items={[
              { id: "all", name: t("dataAdmin.tools.allFeatures") },
              ...tools.map((id) => ({ id: id as string, name: text.tool(id) })),
            ]}
            selectedKey={tool ?? "all"}
            onSelectionChange={(key) => setTool(key === "all" ? null : (key as AdminTool))}
          >
            {(item) => <SelectItem id={item.id}>{item.name}</SelectItem>}
          </Select>
        </div>
        <DatePicker label={t("dataAdmin.tools.from")} value={from} onChange={setFrom} />
        <DatePicker label={t("dataAdmin.tools.to")} value={to} onChange={setTo} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {data && !error && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("dataAdmin.tools.fields.name")}</TableHead>
                <TableHead>{t("dataAdmin.tools.feature")}</TableHead>
                <TableHead>{t("dataAdmin.tools.fields.module")}</TableHead>
                <TableHead>{t("dataAdmin.tools.who")}</TableHead>
                <TableHead>{t("dataAdmin.tools.when")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={5} emptyMessage={t("dataAdmin.tools.noHistory")}>
              {data.entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell>{entry.name}</TableCell>
                  <TableCell>{text.tool(entry.tool)}</TableCell>
                  <TableCell>
                    {entry.module ? display.getModulePlural(entry.module) : "—"}
                  </TableCell>
                  <TableCell>{data.names[entry.actorId] ?? "—"}</TableCell>
                  <TableCell>{formatDateTime(entry.occurredAt, format)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {data.entries.length >= SHOWN && (
            <p className="text-sm text-text-muted">
              {t("dataAdmin.tools.historyLimit", { max: SHOWN })}
            </p>
          )}
        </>
      )}
    </div>
  );
}
