"use client";

import {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditArea,
  type AuditEntry,
  type HistoryPage,
} from "@crm/core/audit-log/model";
import { formatDateTime } from "@crm/core/format";
import { useCallback, useState } from "react";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { actorName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { FilterSelect, HistoryFrame, PeriodFilter, useHistory } from "./history-parts";
import type { AuditFilters, LoadPage, SecurityUser } from "./types";

export function AuditLogScreen({
  orgSlug,
  first,
  users,
  modules,
  areas,
  deletedModules,
  load,
}: {
  orgSlug: string;
  first: HistoryPage<AuditEntry>;
  users: readonly SecurityUser[];
  /** Modules whose records are listed; empty for a viewer who sees settings alone. */
  modules: readonly string[];
  /** The settings offered in the filter. */
  areas: readonly AuditArea[];
  /** Names of modules that no longer exist, by API name. */
  deletedModules?: Readonly<Record<string, string>>;
  load: LoadPage<AuditFilters, AuditEntry>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [filters, setFilters] = useState<AuditFilters>({});
  const history = useHistory(load, filters, first);
  const change = (next: AuditFilters) => setFilters((old) => ({ ...old, ...next }));
  const moduleName = useCallback(
    (module: string, form: "singular" | "plural") =>
      form === "plural"
        ? display.getModulePlural(module, deletedModules?.[module])
        : display.getModuleSingular(module, deletedModules?.[module]),
    [display, deletedModules],
  );
  const entityOf = ({ area, module }: AuditEntry) => {
    if (!area) return moduleName(module ?? "", "singular");
    const name = t(`access.auditLog.areas.${area}`);
    return module
      ? t("access.auditLog.inModule", { area: name, module: moduleName(module, "plural") })
      : name;
  };
  /** A value shown from behind its mask is noted with the record and the names of the fields. */
  const settingName = ({ area, module, targetName }: AuditEntry) => {
    if (!targetName) return "—";
    const at = targetName.lastIndexOf(" · ");
    if (area !== "field_masking" || !module || at < 0) return targetName;
    const fields = targetName.slice(at + 3).split(", ");
    const labels = fields.map((apiName) =>
      display.getFieldLabel(module, { apiName, label: apiName.replaceAll("_", " ") }),
    );
    return `${targetName.slice(0, at)} · ${labels.join(", ")}`;
  };
  return (
    <HistoryFrame
      title={t("access.auditLog.title")}
      help={
        <>
          <p>{t("access.auditLog.help")}</p>
          {modules.length === 0 && <p>{t("access.auditLog.settingsOnly")}</p>}
        </>
      }
      history={history}
      filters={
        <>
          <FilterSelect
            label={t("access.auditLog.entity")}
            all={t("access.auditLog.allEntities")}
            value={filters.entity}
            onChange={(entity) => change({ entity })}
            options={[
              ...modules.map((id) => ({ id: `record:${id}`, name: moduleName(id, "plural") })),
              ...areas.map((area) => ({
                id: `setting:${area}`,
                name: `${t("access.auditLog.settings")}: ${t(`access.auditLog.areas.${area}`)}`,
              })),
            ]}
          />
          <FilterSelect
            label={t("access.auditLog.action")}
            all={t("access.auditLog.allActions")}
            value={filters.action}
            onChange={(action) => change({ action: action as AuditAction | undefined })}
            options={AUDIT_ACTIONS.map((id) => ({ id, name: t(`access.auditLog.actions.${id}`) }))}
          />
          <FilterSelect
            label={t("access.auditLog.user")}
            all={t("access.auditLog.allUsers")}
            value={filters.userId}
            onChange={(userId) => change({ userId })}
            options={users}
          />
          <PeriodFilter onChange={change} />
        </>
      }
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("access.auditLog.time")}</TableHead>
            <TableHead>{t("access.auditLog.user")}</TableHead>
            <TableHead>{t("access.auditLog.action")}</TableHead>
            <TableHead>{t("access.auditLog.entity")}</TableHead>
            <TableHead>{t("access.auditLog.name")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("access.auditLog.empty")}>
          {history.entries.map((entry) => (
            <TableRow key={entry.id}>
              <TableCell>{formatDateTime(entry.occurredAt, format)}</TableCell>
              <TableCell>
                {entry.actorName
                  ? actorName({ id: entry.actorId, name: entry.actorName }, t)
                  : t("access.auditLog.formerUser")}
              </TableCell>
              <TableCell>{t(`access.auditLog.actions.${entry.action}`)}</TableCell>
              <TableCell>{entityOf(entry)}</TableCell>
              <TableCell>
                {entry.open && entry.module && entry.targetId ? (
                  <Link href={moduleRecordPath(orgSlug, entry.module, entry.targetId)}>
                    {entry.targetName ?? entry.targetId}
                  </Link>
                ) : (
                  settingName(entry)
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </HistoryFrame>
  );
}
