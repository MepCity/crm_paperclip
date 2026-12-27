"use client";

import {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditArea,
  type AuditEntry,
  type HistoryPage,
} from "@crm/core/audit-log/model";
import { formatDateTime, formatTime, zonedDay } from "@crm/core/format";
import { serializeCsv } from "@crm/core/transfer/csv";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { actorName } from "@/i18n/access-names";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { saveBlob } from "@/lib/save-blob";
import { FilterSelect, HistoryFrame, PeriodFilter, useHistory } from "./history-parts";
import type { AuditFilters, LoadPage, SecurityUser } from "./types";

/** Most entries one export holds, the newest first. */
const EXPORT_LIMIT = 10_000;
const SPOKEN: ReadonlySet<AuditAction> = new Set([
  "created",
  "updated",
  "deleted",
  "restored",
  "purged",
  "converted",
  "merged",
  "cloned",
  "locked",
  "shared",
]);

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
  /** With `forFile` the names of people are the stored ones. */
  load: (
    ...args: [...Parameters<LoadPage<AuditFilters, AuditEntry>>, forFile?: boolean]
  ) => ReturnType<LoadPage<AuditFilters, AuditEntry>>;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const [filtering, setFiltering] = useState(false);
  const [exporting, setExporting] = useState<"busy" | "failed" | null>(null);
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
  const settingName = ({ area, module, targetId, targetName }: AuditEntry) => {
    if (!targetName) return "—";
    if (area === "list_views" && module)
      return builtInViewLabel(
        { id: targetId ?? "", name: targetName, systemDefined: true, isDefault: false },
        module.replaceAll("_", " "),
        moduleName(module, "plural"),
        t,
      );
    const at = targetName.lastIndexOf(" · ");
    if (area !== "field_masking" || !module || at < 0) return targetName;
    const fields = targetName.slice(at + 3).split(", ");
    const labels = fields.map((apiName) =>
      display.getFieldLabel(module, { apiName, label: apiName.replaceAll("_", " ") }),
    );
    return `${targetName.slice(0, at)} · ${labels.join(", ")}`;
  };
  const sentence = (entry: AuditEntry) => {
    const action = t(`access.auditLog.actions.${entry.action}`);
    const entity = entityOf(entry);
    // Only plain verbs fit in front of "a Task named"; the others already are whole phrases.
    if (entry.area || !SPOKEN.has(entry.action)) return `${action}: ${entity} - `;
    const said = t("access.auditLog.sentence", {
      action: action.toLocaleLowerCase(language),
      entity,
    });
    return said.charAt(0).toLocaleUpperCase(language) + said.slice(1);
  };
  const who = (entry: AuditEntry) =>
    entry.actorName
      ? actorName({ id: entry.actorId, name: entry.actorName }, t)
      : t("access.auditLog.formerUser");
  const describe = (entry: AuditEntry) => {
    const subject =
      entry.open && entry.module && entry.targetId ? (
        <Link
          className="font-semibold"
          href={moduleRecordPath(orgSlug, entry.module, entry.targetId)}
        >
          {entry.targetName ?? entry.targetId}
        </Link>
      ) : (
        <strong className="font-semibold">{settingName(entry)}</strong>
      );
    if (entry.action !== "downloaded") {
      return (
        <>
          {sentence(entry)}
          {subject}
        </>
      );
    }
    const placeholder = "\uFFFC";
    const [before, after] = t("access.auditLog.downloadSentence", {
      target: placeholder,
      entity: entityOf(entry),
    }).split(placeholder);
    return (
      <>
        {before}
        {subject}
        {after}
      </>
    );
  };
  async function exportAll() {
    setExporting("busy");
    try {
      const entries: AuditEntry[] = [];
      let next: string | null = null;
      do {
        const page: HistoryPage<AuditEntry> = await load(filters, next, true);
        entries.push(...page.entries);
        next = page.next;
      } while (next && entries.length < EXPORT_LIMIT);
      const head = (["time", "user", "action", "entity", "name"] as const).map((column) =>
        t(`access.auditLog.${column}`),
      );
      const rows = entries.map((entry) => [
        formatDateTime(entry.occurredAt, format),
        who(entry),
        t(`access.auditLog.actions.${entry.action}`),
        entityOf(entry),
        settingName(entry),
      ]);
      saveBlob(
        new Blob(["\ufeff", serializeCsv(head, rows)], { type: "text/csv;charset=utf-8" }),
        `${t("access.auditLog.title")}.csv`,
      );
      setExporting(null);
    } catch {
      setExporting("failed");
    }
  }
  const days = new Map<string, AuditEntry[]>();
  for (const entry of history.entries) {
    const day = zonedDay(new Date(entry.occurredAt), format.timeZone);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  const today = zonedDay(new Date(), format.timeZone);
  const previousDay = new Date(`${today}T00:00:00.000Z`);
  previousDay.setUTCDate(previousDay.getUTCDate() - 1);
  const yesterday = previousDay.toISOString().slice(0, 10);
  const dayName = new Intl.DateTimeFormat(language, {
    timeZone: format.timeZone,
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const heading = (day: string, occurredAt: string) => {
    const parts = dayName.formatToParts(new Date(occurredAt));
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value;
    const date = `${value("weekday")}, ${value("month")} ${value("day")}, ${value("year")}`;
    if (day === today) return `${t("access.auditLog.today")} - ${date}`;
    if (day === yesterday) return `${t("access.auditLog.yesterday")} - ${date}`;
    return date;
  };
  return (
    <HistoryFrame
      title={t("access.auditLog.title")}
      help={
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p>{t("access.auditLog.help")}</p>
            {modules.length === 0 && <p>{t("access.auditLog.settingsOnly")}</p>}
          </div>
          <span className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              isPending={exporting === "busy"}
              onPress={() => void exportAll()}
            >
              {t("access.auditLog.export")}
            </Button>
            <TooltipTrigger>
              <Button variant="icon" aria-label={t("access.auditLog.exportInfo")}>
                <Icons.info className="size-4" aria-hidden />
              </Button>
              <Tooltip>{t("access.auditLog.exportHelp", { count: EXPORT_LIMIT })}</Tooltip>
            </TooltipTrigger>
          </span>
          {exporting === "failed" && (
            <p role="alert" className="w-full text-danger">
              {t("access.auditLog.error")}
            </p>
          )}
        </div>
      }
      history={history}
      filters={
        <>
          <div className="flex w-full items-center justify-between rounded bg-surface-muted px-4 py-2">
            <h3 className="text-sm font-semibold">{t("access.auditLog.latest")}</h3>
            <Button
              variant="icon"
              aria-label={t("access.auditLog.filter")}
              aria-expanded={filtering}
              onPress={() => setFiltering(!filtering)}
            >
              <Icons.filter className="size-4" aria-hidden />
            </Button>
          </div>
          {filtering && (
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
                options={AUDIT_ACTIONS.map((id) => ({
                  id,
                  name: t(`access.auditLog.actions.${id}`),
                }))}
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
          )}
        </>
      }
    >
      {days.size ? (
        [...days].map(([day, entries]) => (
          <section key={day} aria-labelledby={`audit-${day}`} className="mb-6">
            <h4
              id={`audit-${day}`}
              className="mb-2 text-(length:--text-settings-audit) font-semibold"
            >
              {heading(day, entries[0]?.occurredAt ?? day)}
            </h4>
            <ul className="space-y-2">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-baseline gap-4 text-(length:--text-settings-audit)"
                >
                  <time dateTime={entry.occurredAt} className="shrink-0 text-xs text-text-muted">
                    {formatTime(entry.occurredAt, format)}
                  </time>
                  <span className="min-w-0 wrap-anywhere">
                    {who(entry)} {describe(entry)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <p className="text-sm text-text-muted">{t("access.auditLog.empty")}</p>
      )}
    </HistoryFrame>
  );
}
