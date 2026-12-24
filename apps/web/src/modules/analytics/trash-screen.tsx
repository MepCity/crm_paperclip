"use client";

import { DASHBOARD_TRASH_DAYS } from "@crm/core/dashboards/types";
import { formatNumber } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { componentTitle, dashboardTitle } from "./labels";
import { cellClass, headClass, ManageHeader, NONE, useChange, useLayout } from "./manage-parts";
import { manageDashboardsPath } from "./paths";
import type { DashboardActions, TrashList } from "./port";

interface Row {
  id: string;
  name: string;
  /** The columns between the name and who deleted it. */
  middle: readonly string[];
  deletedBy: string | null;
  daysLeft: number;
}

/** What was deleted in the last days; every row can come back or go for good. */
export function DeletedDashboardsScreen({
  orgSlug,
  trash,
  actions,
}: {
  orgSlug: string;
  trash: TrashList;
  actions: Pick<DashboardActions, "restore" | "restoreComponent" | "purge" | "purgeComponent">;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const [layout, setLayout] = useLayout();
  const [tab, setTab] = useState<"dashboards" | "components">("dashboards");
  const [purging, setPurging] = useState<Row | null>(null);
  const { busy, alert, change } = useChange(() => router.refresh());
  const columns = (
    tab === "dashboards"
      ? ["dashboard", "description", "count", "sharedWith", "deletedBy", "daysLeft"]
      : ["component", "type", "relatedDashboard", "deletedBy", "daysLeft"]
  ) as readonly (
    | "dashboard"
    | "description"
    | "count"
    | "sharedWith"
    | "component"
    | "type"
    | "relatedDashboard"
    | "deletedBy"
    | "daysLeft"
  )[];
  const rows: Row[] =
    tab === "dashboards"
      ? trash.dashboards.map((item) => ({
          ...item,
          name: dashboardTitle(item, t),
          middle: [
            item.description || NONE,
            formatNumber(item.components, format),
            t(`dashboards.access.${item.access}`),
          ],
        }))
      : trash.components.map((item) => ({
          ...item,
          name: componentTitle(item.title, t),
          middle: [t(`dashboards.types.${item.type}`), dashboardTitle(item.dashboard, t)],
        }));
  const menu = (row: Row) => (
    <MenuTrigger>
      <Button
        variant="icon"
        size="compact"
        isDisabled={busy}
        aria-label={t("dashboards.manage.actions", { name: row.name })}
        className="shrink-0"
      >
        <Icons.ellipsis className="size-4" aria-hidden />
      </Button>
      <Menu>
        <MenuItem
          onAction={() =>
            void change(
              () =>
                tab === "dashboards" ? actions.restore(row.id) : actions.restoreComponent(row.id),
              {
                conflict: t("dashboards.trash.nameTaken"),
                validation: t("dashboards.trash.noRoom"),
              },
            )
          }
        >
          {t("dashboards.trash.restore")}
        </MenuItem>
        <MenuItem variant="danger" onAction={() => setPurging(row)}>
          {t("dashboards.trash.purge")}
        </MenuItem>
      </Menu>
    </MenuTrigger>
  );
  return (
    <section
      aria-label={t("dashboards.trash.title")}
      className="min-h-full bg-bg text-md text-text"
    >
      <ManageHeader
        title={t("dashboards.trash.title")}
        backHref={manageDashboardsPath(orgSlug)}
        backLabel={t("dashboards.manage.back")}
        layout={layout}
        onLayout={setLayout}
      />
      <p className="px-3 pt-3 text-text-muted">
        {t("dashboards.trash.hint", { count: DASHBOARD_TRASH_DAYS })}
      </p>
      {alert}
      <div
        role="tablist"
        aria-label={t("dashboards.trash.title")}
        className="flex gap-5 border-b border-border px-3 pt-3"
      >
        {(["dashboards", "components"] as const).map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`trash-${name}`}
            aria-selected={tab === name}
            aria-controls="trash-list"
            className={`-mb-px cursor-pointer border-b-2 pb-2 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${tab === name ? "border-primary font-semibold" : "border-transparent"}`}
            onClick={() => setTab(name)}
          >
            {t(`dashboards.trash.${name}`)}{" "}
            <span className="text-text-muted">{formatNumber(trash[name].length, format)}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id="trash-list" aria-labelledby={`trash-${tab}`} className="p-3">
        {!rows.length ? (
          <p className="py-12 text-center text-text-muted">
            {t(
              tab === "dashboards"
                ? "dashboards.trash.noDashboards"
                : "dashboards.trash.noComponents",
            )}
          </p>
        ) : layout === "list" ? (
          <div className="overflow-x-auto rounded-xl bg-surface">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b-2 border-border">
                  {columns.map((name) => (
                    <th key={name} scope="col" className={headClass}>
                      {t(`dashboards.trash.columns.${name}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-border last:border-b-0">
                    <td className={cellClass}>
                      <div className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate">{row.name}</span>
                        {menu(row)}
                      </div>
                    </td>
                    {row.middle.map((text, index) => (
                      <td key={columns[index + 1]} className={cellClass} title={text}>
                        {text}
                      </td>
                    ))}
                    <td className={cellClass}>{row.deletedBy ?? NONE}</td>
                    <td className={cellClass}>{formatNumber(row.daysLeft, format)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {rows.map((row) => (
              <li
                key={row.id}
                className="space-y-2 rounded-md border border-border bg-surface p-4 text-sm"
              >
                <div className="flex items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-md font-semibold">{row.name}</span>
                  {menu(row)}
                </div>
                {[...row.middle, row.deletedBy ?? NONE, formatNumber(row.daysLeft, format)].map(
                  (text, index) => (
                    <p key={columns[index + 1]} className="truncate text-text-muted">
                      {t(`dashboards.trash.columns.${columns[index + 1] ?? "daysLeft"}`)}: {text}
                    </p>
                  ),
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        isOpen={purging !== null}
        onOpenChange={(open) => !open && setPurging(null)}
        title={t("dashboards.trash.purge")}
        message={t("dashboards.trash.purgeText", { name: purging?.name ?? "" })}
        confirmLabel={t("dashboards.trash.purge")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={() => {
          const target = purging;
          setPurging(null);
          if (target)
            void change(() =>
              tab === "dashboards" ? actions.purge(target.id) : actions.purgeComponent(target.id),
            );
        }}
      />
    </section>
  );
}
