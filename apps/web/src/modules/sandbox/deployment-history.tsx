"use client";

import { formatDateTime } from "@crm/core/format";
import type { DeployedItem, Deployment } from "@crm/core/sandbox";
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
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";

export const ACTION_TEXT = {
  added: "dataAdmin.sandbox.added",
  changed: "dataAdmin.sandbox.changed",
  removed: "dataAdmin.sandbox.removed",
} as const;

export function useKindText(): (kind: string) => string {
  const t = useUiTranslations();
  return (kind) => t(`dataAdmin.sandbox.kinds.${kind}` as MessageKey);
}

export function DeploymentHistory({
  id,
  history,
  nameOf,
}: {
  id?: string;
  history: readonly Deployment[];
  nameOf: (userId: string) => string;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const kindText = useKindText();
  const display = useMetadataDisplayAdapter();
  const describe = (item: DeployedItem) => {
    const module = item.module ? ` · ${display.getModulePlural(item.module)}` : "";
    return `${kindText(item.kind)}: ${item.name}${module} (${t(ACTION_TEXT[item.action])})`;
  };
  return (
    <section id={id} className="rounded-lg border border-border bg-surface p-6 shadow-xs">
      <h2 className="mb-4 text-xl font-semibold text-text">{t("dataAdmin.sandbox.history")}</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("dataAdmin.sandbox.deployedAt")}</TableHead>
            <TableHead>{t("dataAdmin.sandbox.sandboxName")}</TableHead>
            <TableHead>{t("dataAdmin.sandbox.deployedBy")}</TableHead>
            <TableHead>{t("dataAdmin.sandbox.deployedItems")}</TableHead>
            <TableHead>{t("dataAdmin.sandbox.note")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("dataAdmin.sandbox.historyEmpty")}>
          {history.map((entry) => (
            <TableRow key={entry.id}>
              <TableCell>{formatDateTime(entry.deployedAt, format)}</TableCell>
              <TableCell>{entry.sandboxName}</TableCell>
              <TableCell>{nameOf(entry.deployedBy)}</TableCell>
              <TableCell>
                <details>
                  <summary>
                    {t("dataAdmin.sandbox.changesCount", { count: entry.items.length })}
                  </summary>
                  <ul className="mt-1 space-y-1">
                    {entry.items.map((item) => (
                      <li key={`${item.kind}/${item.module}/${item.name}`}>{describe(item)}</li>
                    ))}
                  </ul>
                </details>
              </TableCell>
              <TableCell>{entry.note || "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
