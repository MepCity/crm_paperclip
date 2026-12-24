"use client";

import { formatDateTime } from "@crm/core/format";
import { compareText } from "@crm/core/text";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import type { ReportListItem } from "./port";
import {
  REPORT_MODULES,
  type ReportBuilderActions,
  type ReportItemActions,
  reportErrorKey,
} from "./report-actions";
import { ReportBuilder } from "./report-builder";
import { reportPath, reportTitle } from "./report-paths";
import {
  folderKey,
  type ReportChoice,
  ReportsCategorySelector,
  reportsOf,
} from "./reports-category-selector";

export function ReportsScreen({
  orgSlug,
  userId,
  canManage,
  initialReports,
  actions,
  builderActions,
}: {
  orgSlug: string;
  userId: string;
  canManage: boolean;
  /** Null when the list could not be read. */
  initialReports: readonly ReportListItem[] | null;
  actions: ReportItemActions;
  builderActions: ReportBuilderActions;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(REPORT_MODULES);
  const permissions = usePermissions();
  const format = useFormat();
  const [reports, setReports] = useState(initialReports);
  const [choice, setChoice] = useState<ReportChoice>({ category: "all" });
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [building, setBuilding] = useState(false);
  const [primaryModule, setPrimaryModule] = useState("");
  const [deleting, setDeleting] = useState<ReportListItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const folderLabel = (item: ReportListItem) =>
    item.systemFolder ? t(`reports.folders.${item.systemFolder}`) : item.folder;
  const description = (item: ReportListItem) =>
    item.systemFolder ? t(`reports.descriptions.${item.systemFolder}`) : item.description;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the labels only depend on `t`.
  const folders = useMemo(() => {
    const known = new Map<string, string>();
    for (const item of reports ?? []) {
      const key = folderKey(item);
      if (key && !item.deleted) known.set(key, folderLabel(item));
    }
    return [...known]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => compareText(a.label, b.label));
  }, [reports, t]);
  const needle = query.trim().toLocaleLowerCase();
  const visible = reportsOf(reports ?? [], choice, userId).filter((item) =>
    `${reportTitle(item, t)} ${description(item)} ${folderLabel(item)}`
      .toLocaleLowerCase()
      .includes(needle),
  );

  /** Every change is followed by the stored list, so the screen never shows a guess. */
  async function change(
    work: () => Promise<{ ok: true } | { ok: false; error: { code: string } }>,
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await work();
      if (!outcome.ok) setError(t(reportErrorKey(outcome.error.code)));
      const list = await actions.list();
      if (list.ok) setReports(list.value);
      else if (outcome.ok) setError(t("modules.reports.error"));
    } catch {
      setError(t("reports.actionError"));
    } finally {
      setBusy(false);
    }
  }

  if (building)
    return (
      <ReportBuilder
        module={primaryModule}
        folders={folders.filter((f) => f.key.startsWith("own:")).map((f) => f.label)}
        actions={builderActions}
        onCancel={() => {
          setBuilding(false);
          setPrimaryModule("");
        }}
        onSaved={(report) => window.location.assign(reportPath(orgSlug, report.id))}
      />
    );

  const closeCreate = () => {
    setCreating(false);
    setPrimaryModule("");
  };
  const rowMenu = (report: ReportListItem, name: string) => {
    if (report.deleted)
      return [
        <MenuItem key="restore" onAction={() => void change(() => actions.restore(report.id))}>
          {t("reports.restore")}
        </MenuItem>,
      ];
    return [
      report.canManage && (
        <MenuItem
          key="edit"
          onAction={() => window.location.assign(`${reportPath(orgSlug, report.id)}/edit`)}
        >
          {t("reports.edit")}
        </MenuItem>
      ),
      report.canClone && (
        <MenuItem
          key="clone"
          onAction={() =>
            void change(() => actions.clone(report.id, t("reports.cloneName", { name })))
          }
        >
          {t("reports.clone")}
        </MenuItem>
      ),
      report.canManage && (
        <MenuItem key="delete" variant="danger" onAction={() => setDeleting(report)}>
          {t("reports.delete")}
        </MenuItem>
      ),
    ].filter(Boolean);
  };

  return (
    <section
      aria-label={t("modules.reports.reports")}
      className="min-h-full bg-bg p-3 text-md text-text"
    >
      <TopAlignedModal
        isOpen={creating}
        onOpenChange={(open) => (open ? setCreating(true) : closeCreate())}
        aria-labelledby="report-create-title"
        panelStyle={{ width: "min(600px, 95vw)" }}
      >
        <div className="space-y-6 p-8">
          <h2 id="report-create-title" className="text-xl font-semibold">
            {t("modules.observedFlows.createReport")}
          </h2>
          <p className="leading-relaxed">{t("modules.reports.primaryDescription")}</p>
          <Select
            label={t("modules.observedFlows.selectPrimaryModule")}
            placeholder={t("modules.observedFlows.selectModule")}
            items={modules
              .filter((id) => moduleAllows(permissions, id, "view"))
              .map((id) => ({ id }))}
            value={primaryModule || null}
            onChange={(key) => setPrimaryModule(String(key))}
          >
            {(item) => <SelectItem id={item.id}>{display.getModulePlural(item.id)}</SelectItem>}
          </Select>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={closeCreate}>
              {t("modules.observedFlows.cancel")}
            </Button>
            <Button
              isDisabled={!primaryModule}
              onPress={() => {
                setCreating(false);
                setBuilding(true);
              }}
            >
              {t("modules.observedFlows.continue")}
            </Button>
          </div>
        </div>
      </TopAlignedModal>
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3">
        <ReportsCategorySelector folders={folders} value={choice} onChange={setChoice} />
        <div className="flex items-center gap-4">
          <div className="w-60 rounded-md border border-control-border bg-surface px-2">
            <TextField
              label={t("modules.reports.searchAll")}
              placeholder={t("modules.reports.searchAll")}
              hideLabel
              variant="search"
              value={query}
              onChange={setQuery}
              prefix={<Icons.filterSearch className="size-4" aria-hidden />}
            />
          </div>
          {canManage && (
            <Button variant="recordPrimary" onPress={() => setCreating(true)}>
              {t("modules.reports.createReport")}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="pb-3 text-danger">
          {error}
        </p>
      )}
      {reports === null ? (
        <div>
          <p role="alert">{t("modules.reports.error")}</p>
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => void change(async () => ({ ok: true }))}
          >
            {t("modules.assignment.retry")}
          </Button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-surface">
          <table className="w-full table-fixed border-collapse text-left">
            <colgroup>
              <col className="w-14" />
              <col className="w-[29%]" />
              <col className="w-1/4" />
              <col className="w-[15%]" />
              <col className="w-[15%]" />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b-2 border-border">
                <th scope="col">
                  <span className="sr-only">{t("modules.reports.favorites")}</span>
                </th>
                {(
                  ["reportName", "description", "folder", "lastAccessed", "createdBy"] as const
                ).map((heading) => (
                  <th key={heading} scope="col" className="px-3 py-2 font-semibold">
                    {t(`modules.reports.${heading}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((report) => {
                const name = reportTitle(report, t);
                return (
                  <tr key={report.id} className="group border-b border-border">
                    <td className="py-4 pl-4">
                      {!report.deleted && (
                        <Button
                          variant="icon"
                          size="compact"
                          isDisabled={busy}
                          aria-pressed={report.favorite}
                          aria-label={t(
                            report.favorite ? "reports.removeFavorite" : "reports.addFavorite",
                            { name },
                          )}
                          onPress={() =>
                            void change(() => actions.favorite(report.id, !report.favorite))
                          }
                          className={report.favorite ? "text-primary" : "text-text-muted"}
                        >
                          <span aria-hidden>{report.favorite ? "★" : "☆"}</span>
                        </Button>
                      )}
                    </td>
                    <td className="px-3 py-4">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {report.deleted ? (
                          <span className="min-w-0 truncate">{name}</span>
                        ) : (
                          <Link href={reportPath(orgSlug, report.id)} className="min-w-0 truncate">
                            {name}
                          </Link>
                        )}
                        {(report.canManage || report.canClone) && (
                          <MenuTrigger>
                            <Button
                              variant="icon"
                              size="compact"
                              isDisabled={busy}
                              aria-label={t("modules.reports.reportActions", { name })}
                              className="shrink-0 text-text-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"
                            >
                              <Icons.ellipsis className="size-4" aria-hidden />
                            </Button>
                            <Menu>{rowMenu(report, name)}</Menu>
                          </MenuTrigger>
                        )}
                      </div>
                    </td>
                    <td className="truncate px-3 py-4" title={description(report)}>
                      {description(report) || "-"}
                    </td>
                    <td className="truncate px-3 py-4">{folderLabel(report) || "-"}</td>
                    <td className="px-3 py-4">
                      {report.lastViewedAt ? formatDateTime(report.lastViewedAt, format) : "-"}
                    </td>
                    <td className="truncate px-3 py-4">{report.createdBy?.name ?? "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 && (
            <p className="py-12 text-center text-text-muted">
              {t(
                "category" in choice && choice.category === "scheduled"
                  ? "reports.scheduledNone"
                  : "reports.noMatches",
              )}
            </p>
          )}
        </div>
      )}
      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("reports.deleteTitle")}
        message={t("reports.deleteText", { name: deleting?.name ?? "" })}
        confirmLabel={t("reports.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target) void change(() => actions.remove(target.id));
        }}
      />
    </section>
  );
}
