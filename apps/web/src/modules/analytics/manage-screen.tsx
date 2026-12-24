"use client";

import { formatDateTime, formatRelativeTime } from "@crm/core/format";
import { compareText } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { TextField } from "@/components/ui/text-field";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { type Category, inCategory } from "./categories";
import { DashboardEditor, type EditorContext } from "./dashboard-editor";
import { dashboardTitle } from "./labels";
import {
  CategorySelect,
  cellClass,
  FavoriteButton,
  headClass,
  ManageHeader,
  NONE,
  useChange,
  useLayout,
} from "./manage-parts";
import { dashboardPath, deletedDashboardsPath } from "./paths";
import type { DashboardActions, DashboardListItem } from "./port";

const SORTS = ["name", "createdAt", "updatedAt", "viewedAt"] as const;
type Sort = { by: (typeof SORTS)[number]; descending: boolean };

function RenameDialog({
  name,
  busy,
  onSave,
  onCancel,
}: {
  name: string;
  busy: boolean;
  onSave(name: string): void;
  onCancel(): void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [value, setValue] = useState(name);
  const next = value.trim();
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => !open && onCancel()}
      panelStyle={{ width: "min(480px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (next && !busy) onSave(next);
        }}
      >
        <h2 id={titleId} className="text-xl font-semibold">
          {t("dashboards.manage.renameTitle")}
        </h2>
        <TextField
          label={t("dashboards.manage.columns.name")}
          autoFocus
          maxLength={255}
          value={value}
          onChange={setValue}
        />
        <footer className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onCancel}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!next || busy}>
            {t("modules.observedFlows.save")}
          </Button>
        </footer>
      </form>
    </TopAlignedModal>
  );
}

/** Every dashboard somebody may open, with what is known about each. */
export function ManageDashboardsScreen({
  orgSlug,
  userId,
  items,
  editor,
  now: loadedAt,
  actions,
}: {
  orgSlug: string;
  userId: string;
  items: readonly DashboardListItem[];
  /** Null: this person may only look at dashboards. */
  editor: EditorContext | null;
  /** When the list was read. */
  now: string;
  actions: DashboardActions;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const router = useRouter();
  const [layout, setLayout] = useLayout();
  const [category, setCategory] = useState<Category>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<DashboardListItem | null>(null);
  const [deleting, setDeleting] = useState<DashboardListItem | null>(null);
  const { busy, alert, change } = useChange(() => router.refresh());
  const [now, setNow] = useState(() => new Date(loadedAt));
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const title = (item: DashboardListItem) => dashboardTitle(item, t);

  if (creating && editor)
    return (
      <DashboardEditor
        context={editor}
        actions={actions}
        onCancel={() => setCreating(false)}
        onSaved={(dashboard) => router.push(dashboardPath(orgSlug, dashboard.id))}
      />
    );

  const needle = query.trim().toLocaleLowerCase();
  const visible = items.filter(
    (item) =>
      inCategory(item, category, userId) &&
      `${title(item)} ${item.description}`.toLocaleLowerCase().includes(needle),
  );
  if (sort)
    visible.sort((a, b) => {
      const { by } = sort;
      const order =
        by === "name" ? compareText(title(a), title(b)) : (a[by] ?? "").localeCompare(b[by] ?? "");
      return sort.descending ? -order : order;
    });
  const viewed = (item: DashboardListItem) =>
    item.viewedAt ? formatRelativeTime(item.viewedAt, now, format) : NONE;
  const moment = (value: string | null) => (value ? formatDateTime(value, format) : NONE);
  const favorite = (item: DashboardListItem) => (
    <FavoriteButton
      name={title(item)}
      favorite={item.favorite}
      isDisabled={busy}
      onPress={() => void change(() => actions.favorite(item.id, !item.favorite))}
    />
  );
  const menu = (item: DashboardListItem) =>
    editor && (
      <MenuTrigger>
        <Button
          variant="icon"
          size="compact"
          isDisabled={busy}
          aria-label={t("dashboards.manage.actions", { name: title(item) })}
          className="shrink-0 opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <Icons.ellipsis className="size-4" aria-hidden />
        </Button>
        <Menu>
          {item.canEdit && (
            <MenuItem onAction={() => setRenaming(item)}>{t("dashboards.manage.rename")}</MenuItem>
          )}
          <MenuItem
            onAction={() =>
              void change(() =>
                actions.clone(item.id, t("dashboards.cloneName", { name: title(item) })),
              )
            }
          >
            {t("dashboards.clone")}
          </MenuItem>
          {item.canEdit && (
            <MenuItem variant="danger" onAction={() => setDeleting(item)}>
              {t("dashboards.delete")}
            </MenuItem>
          )}
        </Menu>
      </MenuTrigger>
    );
  const link = (item: DashboardListItem) => (
    <Link href={dashboardPath(orgSlug, item.id)} className="min-w-0 truncate">
      {title(item)}
    </Link>
  );
  const heading = (by: Sort["by"], label: string) => {
    const active = sort?.by === by;
    return (
      <th
        scope="col"
        className={headClass}
        aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
      >
        <button
          type="button"
          className="cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={() => setSort({ by, descending: active ? !sort.descending : false })}
        >
          {label} {active && <span aria-hidden>{sort.descending ? "↓" : "↑"}</span>}
        </button>
      </th>
    );
  };
  return (
    <section
      aria-label={t("dashboards.manage.title")}
      className="min-h-full bg-bg text-md text-text"
    >
      <ManageHeader
        title={t("dashboards.manage.title")}
        backHref={dashboardPath(orgSlug)}
        backLabel={t("dashboards.records.back")}
        layout={layout}
        onLayout={setLayout}
      >
        {editor && <Link href={deletedDashboardsPath(orgSlug)}>{t("dashboards.trash.title")}</Link>}
        {editor && (
          <Button variant="recordPrimary" size="toolbar" onPress={() => setCreating(true)}>
            {t("modules.analytics.createDashboard")}
          </Button>
        )}
      </ManageHeader>
      {alert}
      <div className="flex flex-wrap items-center gap-3 p-3">
        <CategorySelect value={category} onChange={setCategory} />
        <div className="w-60">
          <TextField
            label={t("dashboards.search")}
            placeholder={t("dashboards.search")}
            hideLabel
            variant="filter-search"
            size="fill"
            value={query}
            onChange={setQuery}
          />
        </div>
      </div>
      {!visible.length ? (
        <p className="py-12 text-center text-text-muted">{t("dashboards.noMatches")}</p>
      ) : layout === "list" ? (
        <div className="mx-3 overflow-x-auto rounded-xl bg-surface">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b-2 border-border">
                {heading("name", t("dashboards.manage.columns.name"))}
                <th scope="col" className={headClass}>
                  {t("dashboards.manage.columns.description")}
                </th>
                <th scope="col" className={headClass}>
                  {t("dashboards.manage.columns.createdBy")}
                </th>
                {heading("createdAt", t("dashboards.manage.columns.createdAt"))}
                <th scope="col" className={headClass}>
                  {t("dashboards.manage.columns.updatedBy")}
                </th>
                {heading("updatedAt", t("dashboards.manage.columns.updatedAt"))}
                {heading("viewedAt", t("dashboards.manage.columns.viewedAt"))}
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => (
                <tr key={item.id} className="group border-b border-border last:border-b-0">
                  <td className={cellClass}>
                    <div className="flex items-center gap-1.5">
                      {favorite(item)}
                      {link(item)}
                      {menu(item)}
                    </div>
                  </td>
                  <td className={cellClass} title={item.description}>
                    {item.description || NONE}
                  </td>
                  <td className={cellClass}>{item.createdBy?.name ?? NONE}</td>
                  <td className={cellClass}>{moment(item.createdAt)}</td>
                  <td className={cellClass}>{item.updatedBy?.name ?? NONE}</td>
                  <td className={cellClass}>{moment(item.updatedAt)}</td>
                  <td className={cellClass}>{viewed(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="grid gap-3 px-3 pb-3 sm:grid-cols-2 lg:grid-cols-4">
          {visible.map((item) => (
            <li key={item.id} className="group rounded-md border border-border bg-surface">
              <div className="space-y-2 p-4">
                <div className="flex items-center gap-1.5">
                  {favorite(item)}
                  <span className="flex min-w-0 flex-1 font-semibold">{link(item)}</span>
                  {menu(item)}
                </div>
                <p className="text-sm text-text-muted">
                  {t("dashboards.manage.columns.viewedAt")}: {viewed(item)}
                </p>
                <p className="text-sm text-text-muted">
                  {t("dashboards.manage.lastChange")}: {moment(item.updatedAt)}
                </p>
              </div>
              <p className="flex items-center gap-1.5 border-t border-border px-4 py-2 text-sm">
                {item.access === "everyone" ? (
                  <Icons.globe className="size-3.5" aria-hidden />
                ) : (
                  <Icons.users className="size-3.5" aria-hidden />
                )}
                {t(`dashboards.access.${item.access}`)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {renaming && (
        <RenameDialog
          name={title(renaming)}
          busy={busy}
          onCancel={() => setRenaming(null)}
          onSave={(name) => {
            setRenaming(null);
            if (name !== title(renaming)) void change(() => actions.rename(renaming.id, name));
          }}
        />
      )}
      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("dashboards.deleteTitle")}
        message={t("dashboards.deleteText", { name: deleting ? title(deleting) : "" })}
        confirmLabel={t("dashboards.card.delete")}
        cancelLabel={t("common.actions.cancel")}
        tone="danger"
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target) void change(() => actions.remove(target.id));
        }}
      />
    </section>
  );
}
