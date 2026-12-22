"use client";

import { foldCase } from "@crm/core/text";
import { useId, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import "./custom-view-dialog.css";

/** Every view the user sees, with who made it and what they may do with it. */
export function ManageViewsDialog({
  views,
  userNames,
  onEdit,
  onClone,
  onDelete,
  onState,
  onClose,
}: {
  views: readonly ViewSummary[];
  userNames: Readonly<Record<string, string>>;
  onEdit: (id: string) => void;
  onClone: (id: string) => void;
  onDelete: (id: string) => void;
  /** Absent where personal choices cannot be kept. */
  onState?: (id: string, change: { favorite?: boolean; isDefault?: boolean }) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [query, setQuery] = useState("");
  const person = (id: string | undefined) => (id ? (userNames[id] ?? "—") : "");
  const shown = views.filter((view) => foldCase(view.name).includes(foldCase(query.trim())));
  const access = { only_me: "onlyMe", everyone: "everyone", selected: "selectedUsers" } as const;
  const cell = "px-3 py-2 text-left align-middle";
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      aria-labelledby={titleId}
      panelClassName="custom-view-panel"
    >
      <div className="custom-view-content">
        <header className="custom-view-header">
          <h2 id={titleId} className="text-xl font-semibold">
            {t("common.customViews.manage.title")}
          </h2>
          <Button
            variant="ghost"
            size="listIcon"
            aria-label={t("common.customViews.closeModal")}
            onPress={onClose}
          >
            <Icons.close aria-hidden className="h-4 w-4" />
          </Button>
        </header>
        <div className="custom-view-body">
          <input
            type="search"
            aria-label={t("common.customViews.manage.search")}
            placeholder={t("common.customViews.manage.search")}
            className={`${controlClass} max-w-xs`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <table className="w-full text-sm text-text">
            <thead className="border-b border-border">
              <tr>
                {onState ? (
                  <>
                    <th className={cell}>{t("common.customViews.manage.favoriteColumn")}</th>
                    <th className={cell}>{t("common.customViews.manage.defaultColumn")}</th>
                  </>
                ) : null}
                <th className={cell}>{t("common.customViews.manage.name")}</th>
                <th className={cell}>{t("common.customViews.manage.sharedTo")}</th>
                <th className={cell}>{t("common.customViews.manage.createdBy")}</th>
                <th className={cell}>{t("common.customViews.manage.modifiedBy")}</th>
                <th className={cell}>{t("common.customViews.manage.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((view) => {
                const { name, details } = view;
                return (
                  <tr key={view.id} className="border-b border-border">
                    {onState ? (
                      <>
                        <td className={cell}>
                          <input
                            type="checkbox"
                            aria-label={t("common.customViews.manage.favorite", { name })}
                            checked={view.favorite ?? false}
                            onChange={(event) =>
                              onState(view.id, { favorite: event.target.checked })
                            }
                          />
                        </td>
                        <td className={cell}>
                          <input
                            type="checkbox"
                            aria-label={t("common.customViews.manage.isDefault", { name })}
                            checked={view.userDefault ?? false}
                            onChange={(event) =>
                              onState(view.id, { isDefault: event.target.checked })
                            }
                          />
                        </td>
                      </>
                    ) : null}
                    <td className={cell}>{view.systemDefined ? `* ${name}` : name}</td>
                    <td className={cell}>
                      {t(`common.customViews.${access[details?.sharing.access ?? "everyone"]}`)}
                    </td>
                    <td className={cell}>{person(details?.createdBy)}</td>
                    <td className={cell}>{person(details?.modifiedBy)}</td>
                    <td className={cell}>
                      <div className="flex gap-1">
                        {view.editable ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("common.customViews.manage.edit", { name })}
                            onPress={() => onEdit(view.id)}
                          >
                            {t("common.customViews.manage.editLabel")}
                          </Button>
                        ) : null}
                        {view.systemDefined ? null : (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("common.customViews.manage.clone", { name })}
                            onPress={() => onClone(view.id)}
                          >
                            {t("common.customViews.manage.cloneLabel")}
                          </Button>
                        )}
                        {view.editable ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={t("common.customViews.manage.delete", { name })}
                            onPress={() => onDelete(view.id)}
                          >
                            {t("common.customViews.manage.deleteLabel")}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length === 0 ? (
            <p className="text-sm text-text-muted">{t("common.customViews.manage.none")}</p>
          ) : null}
          <p className="text-sm text-text-muted">{t("common.customViews.manage.systemNote")}</p>
        </div>
      </div>
    </TopAlignedModal>
  );
}
