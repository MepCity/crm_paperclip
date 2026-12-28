"use client";

import { formatDateTime } from "@crm/core/format";
import { compareText } from "@crm/core/text";
import { useMemo, useRef, useState } from "react";
import { useTaskRail } from "@/components/shell/task-rail";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuDivider, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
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
  createReportPresenter,
  download,
  exportFile,
  exportRows,
  SHOWN_EXPORT_ROWS,
} from "./present";
import { SYSTEM_FOLDERS, systemFolderKey } from "./ready-made";
import {
  checkedReportExport,
  REPORT_MODULES,
  type ReportBuilderActions,
  type ReportItemActions,
  reportErrorKey,
} from "./report-actions";
import { ReportBuilder } from "./report-builder";
import { showsJoinedRows } from "./report-count";
import { ManageFoldersPanel, useReportFolders } from "./report-folders";
import { folderOfName, reportDescription, reportPath, reportTitle } from "./report-paths";
import {
  folderKey,
  REPORT_CATEGORIES,
  type ReportChoice,
  ReportsCategorySelector,
  reportsOf,
} from "./reports-category-selector";

const placeOf = (key: string) => {
  const at = SYSTEM_FOLDERS.findIndex((folder) => key === `system:${folder}`);
  return at < 0 ? SYSTEM_FOLDERS.length : at;
};

export function ReportsScreen({
  orgSlug,
  userId,
  canManage,
  canExport,
  initialReports,
  actions,
  builderActions,
}: {
  orgSlug: string;
  userId: string;
  canManage: boolean;
  canExport: boolean;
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
  useTaskRail(creating || building);
  const restoreCreateFocus = useRef(false);
  const [primaryModule, setPrimaryModule] = useState("");
  const [deleting, setDeleting] = useState<readonly ReportListItem[]>([]);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);

  const folderLabel = (item: ReportListItem) =>
    item.systemFolder ? t(`reports.folders.${item.systemFolder}`) : item.folder;
  const description = (item: ReportListItem) => reportDescription(item, t);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the labels only depend on `t`.
  const folders = useMemo(() => {
    const known = new Map<string, string>();
    for (const item of reports ?? []) {
      const key = folderKey(item);
      if (key && !item.deleted && !item.offList) known.set(key, folderLabel(item));
    }
    return [...known]
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => placeOf(a.key) - placeOf(b.key) || compareText(a.label, b.label));
  }, [reports, t]);
  const layout = useReportFolders(folders);
  const currentLabel =
    "category" in choice
      ? t(
          REPORT_CATEGORIES.find(({ id }) => id === choice.category)?.labelKey ??
            "modules.reports.allReports",
        )
      : (folders.find(({ key }) => key === choice.folder)?.label ??
        (choice.folder.startsWith("own:")
          ? choice.folder.slice(4)
          : t("modules.reports.allReports")));
  const searchLabel = t("modules.reports.searchIn", { name: currentLabel });
  const needle = query.trim().toLocaleLowerCase();
  const visible = reportsOf(reports ?? [], choice, userId).filter((item) =>
    `${reportTitle(item, t)} ${description(item)} ${folderLabel(item)}`
      .toLocaleLowerCase()
      .includes(needle),
  );

  // Only what is on the screen counts as chosen.
  const selected = visible.filter(
    (item) => item.canManage && !item.deleted && selection.has(item.id),
  );
  const destinations = [
    ...SYSTEM_FOLDERS.map((name) => ({
      folder: systemFolderKey(name),
      label: t(`reports.folders.${name}`),
    })),
    ...folders
      .filter(({ key }) => key.startsWith("own:"))
      .map(({ label }) => ({ folder: label, label })),
  ];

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
      if (outcome.ok) setSelection(new Set());
      if (list.ok) setReports(list.value);
      else if (outcome.ok) setError(t("modules.reports.error"));
    } catch {
      setError(t("reports.actionError"));
    } finally {
      setBusy(false);
    }
  }

  /** One after the other; the first refusal ends it, and the list shows how far it came. */
  const changeAll = (
    items: readonly ReportListItem[],
    work: (id: string) => Promise<{ ok: true } | { ok: false; error: { code: string } }>,
  ) =>
    void change(async () => {
      for (const { id } of items) {
        const outcome = await work(id);
        if (!outcome.ok) return outcome;
      }
      return { ok: true };
    });

  /** The same file as "Excel, as shown" of the report; a long one holds the records only. */
  const exportReport = (report: ReportListItem, name: string) =>
    void change(async () => {
      const found = checkedReportExport(await actions.export(report.id));
      if (!found.ok) return found;
      const result = found.value;
      const words = {
        recordCount: t(
          result.joined || showsJoinedRows(result) ? "reports.rowCount" : "reports.recordCount",
        ),
        subtotal: t("reports.subtotal"),
        total: t("reports.grandTotal"),
      };
      const presenter = createReportPresenter(result, t, display, format);
      const form = !result.matrix && result.rowCount > SHOWN_EXPORT_ROWS ? "details" : "shown";
      download(exportFile(name, "xlsx", exportRows(result, presenter, form, words), format));
      return { ok: true };
    });

  if (building)
    return (
      <ReportBuilder
        module={primaryModule}
        folders={folders.map((folder) => folder.label)}
        actions={{
          ...builderActions,
          save: (input, options) =>
            builderActions.save({ ...input, folder: folderOfName(input.folder, t) }, options),
        }}
        onCancel={() => {
          restoreCreateFocus.current = true;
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
    const folder = folderKey(report);
    return [
      <MenuItem key="run" onAction={() => window.location.assign(reportPath(orgSlug, report.id))}>
        {t("reports.run")}
      </MenuItem>,
      report.canEdit && (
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
      canExport && (
        <MenuItem key="export" onAction={() => exportReport(report, name)}>
          {t("reports.export")}
        </MenuItem>
      ),
      folder && (
        <MenuItem key="folder" onAction={() => setChoice({ folder })}>
          {t("reports.showFolder")}
        </MenuItem>
      ),
      report.canManage && <MenuDivider key="separator" />,
      report.canManage && (
        <MenuItem key="delete" variant="danger" onAction={() => setDeleting([report])}>
          {t("reports.delete")}
        </MenuItem>
      ),
    ].filter(Boolean);
  };

  return (
    <section
      aria-label={t("modules.reports.reports")}
      className="flex min-h-full flex-col bg-bg p-3 text-md text-text"
    >
      <TopAlignedModal
        isOpen={creating}
        onOpenChange={(open) => (open ? setCreating(true) : closeCreate())}
        aria-labelledby="report-create-title"
        panelStyle={{ width: "min(var(--size-report-create-dialog), 95vw)" }}
      >
        <div className="space-y-6 p-8">
          <h2 id="report-create-title" className="text-(length:--size-task-title) font-semibold">
            {t("modules.observedFlows.createReport")}
          </h2>
          <div className="space-y-2">
            <h3 className="font-semibold">{t("modules.observedFlows.selectPrimaryModule")}</h3>
            <p className="leading-relaxed">{t("modules.reports.primaryDescription")}</p>
          </div>
          <SearchableSelect
            label={t("modules.observedFlows.selectPrimaryModule")}
            hideLabel
            className="w-(--size-report-primary-select) max-w-full"
            valueText={
              primaryModule
                ? display.getModulePlural(primaryModule)
                : t("modules.reports.choosePrimaryModule")
            }
            options={modules
              .filter((id) => moduleAllows(permissions, id, "view"))
              .map((id) => ({ id, label: display.getModulePlural(id) }))}
            optionKey={({ id }) => id}
            optionText={({ label }) => label}
            selectedKey={primaryModule || null}
            searchLabel={t("reports.builder.searchPrimary")}
            searchPlaceholder={t("reports.builder.searchPrimary")}
            listClassName="max-h-60 overflow-y-auto"
            panelTitle={t("modules.observedFlows.selectPrimaryModule")}
            onSelect={({ id }) => setPrimaryModule(id)}
          >
            {({ id, label }) => <SelectItem id={id}>{label}</SelectItem>}
          </SearchableSelect>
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
        {selected.length ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="status">{t("reports.selected", { count: selected.length })}</p>
            <Button variant="ghost" onPress={() => setSelection(new Set())}>
              {t("reports.clearSelection")}
            </Button>
            <MenuTrigger>
              <Button variant="secondary" isDisabled={busy}>
                {t("reports.moveTo")} <Icons.chevronDown className="size-4" aria-hidden />
              </Button>
              <Menu tall width="create" aria-label={t("reports.moveTo")}>
                {destinations.map(({ folder, label }) => (
                  <MenuItem
                    key={folder}
                    onAction={() => changeAll(selected, (id) => actions.move(id, folder))}
                  >
                    {label}
                  </MenuItem>
                ))}
              </Menu>
            </MenuTrigger>
            <Button variant="secondary" isDisabled={busy} onPress={() => setDeleting(selected)}>
              {t("reports.delete")}
            </Button>
          </div>
        ) : (
          <ReportsCategorySelector
            folders={layout.shown}
            value={choice}
            onChange={setChoice}
            onManage={() => setManaging(true)}
          />
        )}
        {managing && <ManageFoldersPanel folders={layout} onClose={() => setManaging(false)} />}
        <div className="flex items-center gap-4 max-md:max-w-full max-md:flex-wrap">
          <div className="w-60 max-md:max-w-full rounded-md border border-control-border bg-surface px-2">
            <TextField
              label={searchLabel}
              placeholder={searchLabel}
              hideLabel
              variant="search"
              value={query}
              onChange={setQuery}
              prefix={<Icons.filterSearch className="size-4" aria-hidden />}
            />
          </div>
          {canManage && (
            <Button
              ref={(button) => {
                if (button && restoreCreateFocus.current) {
                  restoreCreateFocus.current = false;
                  button.focus();
                }
              }}
              variant="recordPrimary"
              onPress={() => setCreating(true)}
            >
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
        <div className="flex flex-1 flex-col overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full table-fixed border-collapse text-left max-md:min-w-[42rem]">
            <colgroup>
              <col className="w-24" />
              <col className="w-[29%]" />
              <col className="w-1/4" />
              <col className="w-[15%]" />
              <col className="w-[15%]" />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b border-border">
                <th scope="col">
                  <span className="sr-only">{t("modules.reports.favorites")}</span>
                </th>
                {(
                  ["reportName", "description", "folder", "lastAccessed", "createdBy"] as const
                ).map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    className="px-3 py-2 text-center text-sm font-semibold text-text-strong"
                  >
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
                        <div className="flex items-center gap-2">
                          <Checkbox
                            label={t("reports.select", { name })}
                            hideLabel
                            isDisabled={busy || !report.canManage}
                            isSelected={selection.has(report.id)}
                            onChange={(chosen) =>
                              setSelection(
                                new Set(
                                  chosen
                                    ? [...selection, report.id]
                                    : [...selection].filter((id) => id !== report.id),
                                ),
                              )
                            }
                          />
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
                        </div>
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
                        {(report.canManage || !report.deleted) && (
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
            <p className="grid flex-1 place-items-center py-12 text-center text-(--color-settings-description)">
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
        isOpen={deleting.length > 0}
        onOpenChange={(open) => !open && setDeleting([])}
        title={t("reports.deleteTitle")}
        message={
          deleting.length === 1 && deleting[0]
            ? t("reports.deleteText", { name: reportTitle(deleting[0], t) })
            : t("reports.deleteManyText", { count: deleting.length })
        }
        confirmLabel={t("reports.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          const targets = deleting;
          setDeleting([]);
          changeAll(targets, (id) => actions.remove(id));
        }}
      />
    </section>
  );
}
