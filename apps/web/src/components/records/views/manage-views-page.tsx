"use client";

import type { ViewCategory } from "@crm/core/records";
import { foldCase } from "@crm/core/text";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { VIEW_GROUPS, viewCategoryOf } from "@/components/records/list/view-groups";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { EditorPage } from "./editor-page";

/** Every view of a module the person sees, in the groups of the view menu. */
export function ManageViews({
  views,
  userNames,
  editHref,
  onCreate,
  onDelete,
  onState,
  onClose,
}: {
  views: readonly ViewSummary[];
  userNames: Readonly<Record<string, string>>;
  /** Absent where the person may not change the view. */
  editHref: (view: ViewSummary) => string | undefined;
  /** Absent without the right to manage views. */
  onCreate?: () => void;
  /** Resolves to the reason when the views could not all be deleted. */
  onDelete: (ids: readonly string[]) => Promise<string | null>;
  /** Absent where personal choices cannot be kept. */
  onState?: (id: string, change: { favorite?: boolean; isDefault?: boolean }) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ViewCategory | "all">("all");
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const person = (id: string | undefined) => (id ? (userNames[id] ?? "—") : "");
  const shown = views.filter((view) => foldCase(view.name).includes(foldCase(query.trim())));
  const groups = VIEW_GROUPS.filter((group) => category === "all" || group.category === category)
    .map((group) => ({
      ...group,
      rows: shown.filter((view) => viewCategoryOf(view) === group.category),
    }))
    .filter(({ rows }) => rows.length > 0);
  const mayDelete = (view: ViewSummary) => !view.systemDefined && view.editable === true;
  const chosen = shown.filter((view) => mayDelete(view) && ticked.includes(view.id));
  const access = { only_me: "onlyMe", everyone: "everyone", selected: "selectedUsers" } as const;
  const cell = "px-3 py-2 text-left align-middle";
  const [first] = chosen;
  return (
    <EditorPage
      label={t("common.customViews.manage.title")}
      onBack={onClose}
      actions={
        onCreate ? (
          <Button onPress={onCreate}>{t("common.customViews.manage.create")}</Button>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label={t("common.customViews.manage.category")}
          className={controlClass}
          value={category}
          onChange={(event) => setCategory(event.target.value as ViewCategory | "all")}
        >
          <option value="all">{t("common.customViews.manage.all")}</option>
          {VIEW_GROUPS.map((group) => (
            <option key={group.category} value={group.category}>
              {t(group.heading)}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label={t("common.customViews.manage.search")}
          placeholder={t("common.customViews.manage.search")}
          className={`${controlClass} w-64`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {chosen.length ? (
          <Button
            variant="secondary"
            onPress={() => {
              setError(null);
              setAsking(true);
            }}
          >
            {t("common.actions.delete")}
          </Button>
        ) : null}
        <span className="ml-auto text-sm text-text-muted">
          {t("common.customViews.manage.systemNote")}
        </span>
      </div>
      <div className="view-editor-card overflow-x-auto">
        <table className="w-full text-sm text-text">
          <thead className="border-b border-border">
            <tr>
              <th className={cell} />
              <th className={cell}>{t("common.customViews.manage.name")}</th>
              <th className={cell}>{t("common.customViews.manage.sharedTo")}</th>
              <th className={cell}>{t("common.customViews.manage.createdBy")}</th>
              <th className={cell}>{t("common.customViews.manage.modifiedBy")}</th>
              {onState ? (
                <>
                  <th className={cell}>{t("common.customViews.manage.favoriteColumn")}</th>
                  <th className={cell}>{t("common.customViews.manage.defaultColumn")}</th>
                </>
              ) : null}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.category}>
              <tr>
                <th
                  colSpan={onState ? 7 : 5}
                  scope="rowgroup"
                  className={`${cell} font-semibold text-text-strong`}
                >
                  {t(group.heading)}
                </th>
              </tr>
              {group.rows.map((view) => {
                const { id, name, details } = view;
                const href = editHref(view);
                return (
                  <tr key={id} className="border-t border-border">
                    <td className={cell}>
                      <input
                        type="checkbox"
                        aria-label={t("common.customViews.manage.select", { name })}
                        checked={ticked.includes(id) && mayDelete(view)}
                        disabled={!mayDelete(view)}
                        onChange={(event) =>
                          setTicked(
                            event.target.checked
                              ? [...ticked, id]
                              : ticked.filter((other) => other !== id),
                          )
                        }
                      />
                    </td>
                    <td className={cell}>
                      {view.systemDefined ? "* " : null}
                      {href ? <Link href={href}>{name}</Link> : name}
                    </td>
                    <td className={cell}>
                      {t(`common.customViews.${access[details?.sharing.access ?? "everyone"]}`)}
                    </td>
                    <td className={cell}>{person(details?.createdBy)}</td>
                    <td className={cell}>{person(details?.modifiedBy)}</td>
                    {onState ? (
                      <>
                        <td className={cell}>
                          <input
                            type="checkbox"
                            aria-label={t("common.customViews.manage.favorite", { name })}
                            checked={view.favorite ?? false}
                            onChange={(event) => onState(id, { favorite: event.target.checked })}
                          />
                        </td>
                        <td className={cell}>
                          <input
                            type="checkbox"
                            aria-label={t("common.customViews.manage.isDefault", { name })}
                            checked={view.userDefault ?? false}
                            onChange={(event) => onState(id, { isDefault: event.target.checked })}
                          />
                        </td>
                      </>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
        {groups.length === 0 ? (
          <p className="text-sm text-text-muted">{t("common.customViews.manage.none")}</p>
        ) : null}
      </div>
      {asking && first ? (
        <ConfirmDialog
          isOpen
          onOpenChange={setAsking}
          title={t("common.customViews.deleteTitle")}
          message={
            chosen.length === 1
              ? t("common.customViews.deleteMessage", { name: first.name })
              : t("common.customViews.deleteSeveral", { count: chosen.length })
          }
          confirmLabel={t("common.customViews.deleteView")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          errorMessage={error}
          onConfirm={async () => {
            const reason = await onDelete(chosen.map(({ id }) => id));
            setError(reason);
            if (reason) return;
            setTicked([]);
            setAsking(false);
          }}
        />
      ) : null}
    </EditorPage>
  );
}
