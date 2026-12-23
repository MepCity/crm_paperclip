"use client";

import type { FieldDefinition, ModuleApiName } from "@crm/core/records";
import type { SplitView } from "@crm/core/split-views/types";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Icons } from "@/components/ui/icon";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useToolPermission } from "@/lib/access";
import { useUserNames } from "@/lib/api/client/hooks";
import { useSplitFailureText } from "./split-failure";
import { SplitViewDialog } from "./split-view-dialog";
import { useSplitViews } from "./use-split-views";
import "@/components/records/views/custom-view-dialog.css";

const CREATE = "__create__";
const MANAGE = "__manage__";
type Open =
  | { kind: "create" }
  | { kind: "manage" }
  | { kind: "edit"; view: SplitView; back?: boolean };

/** Chooses, creates, changes and deletes the saved split views of a module. */
export function SplitToolbar({
  module,
  fields,
  initialColumns,
}: {
  module: ModuleApiName;
  fields: readonly FieldDefinition[];
  initialColumns: readonly string[];
}) {
  const t = useUiTranslations();
  const failureText = useSplitFailureText();
  const mayManage = useToolPermission("manageViews");
  const { views, view, defaultId, select, save, remove, setDefault } = useSplitViews(module);
  const [open, setOpen] = useState<Open | null>(null);
  const [deleting, setDeleting] = useState<readonly SplitView[]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  if (!view) return null;
  const chooseDefault = (id: string | null) =>
    setDefault(id).catch((failure: unknown) =>
      toast({ variant: "danger", title: failureText(failure) }),
    );
  const isDefault = view.id === defaultId;
  return (
    <>
      <select
        aria-label={t("records.split.views")}
        className="h-[27px] max-w-60 rounded border border-control-border bg-surface px-2 text-sm text-text-muted"
        value={view.id}
        onChange={({ target }) => {
          if (target.value === CREATE) setOpen({ kind: "create" });
          else if (target.value === MANAGE) setOpen({ kind: "manage" });
          else select(target.value);
        }}
      >
        {views.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
        {mayManage ? <option value={CREATE}>{t("records.split.create")}</option> : null}
        <option value={MANAGE}>{t("records.split.manage")}</option>
      </select>
      <MenuTrigger>
        <Button variant="ghost" size="sm" aria-label={t("records.split.actions")}>
          <Icons.settings aria-hidden className="size-4" />
        </Button>
        <Menu
          aria-label={t("records.split.actions")}
          placement="bottom start"
          onAction={(key) => {
            if (key === "edit") setOpen({ kind: "edit", view });
            else if (key === "delete") setDeleting([view]);
            else void chooseDefault(isDefault ? null : view.id);
          }}
        >
          {[
            { id: "edit", label: t("common.actions.edit"), shown: view.editable },
            { id: "delete", label: t("common.actions.delete"), shown: view.deletable },
            {
              id: "default",
              label: t(isDefault ? "records.split.removeDefault" : "records.split.setDefault"),
              shown: true,
            },
          ]
            .filter((item) => item.shown)
            .map((item) => (
              <MenuItem key={item.id} id={item.id} textValue={item.label}>
                {item.label}
              </MenuItem>
            ))}
        </Menu>
      </MenuTrigger>
      {open?.kind === "create" || open?.kind === "edit" ? (
        <SplitViewDialog
          module={module}
          fields={fields}
          initialColumns={initialColumns}
          {...(open.kind === "edit" ? { view: open.view } : {})}
          onCancel={() => setOpen(open.kind === "edit" && open.back ? { kind: "manage" } : null)}
          onSave={async (input) => {
            const saved = await save(input, open.kind === "edit" ? open.view : undefined);
            if (open.kind === "create") select(saved.id);
            setOpen(null);
          }}
        />
      ) : null}
      {open?.kind === "manage" ? (
        <ManageSplitViews
          views={views}
          defaultId={defaultId}
          fields={fields}
          onDefault={(id) => void chooseDefault(id)}
          onEdit={(item) => setOpen({ kind: "edit", view: item, back: true })}
          onDelete={setDeleting}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {deleting.length ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(isOpen) => {
            if (isOpen) return;
            setDeleting([]);
            setDeleteError(null);
          }}
          title={t("records.split.deleteTitle")}
          message={t("records.split.deleteMessage", {
            names: deleting.map((item) => item.name).join(", "),
          })}
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          errorMessage={deleteError}
          onConfirm={async () => {
            try {
              await remove(deleting.map((item) => item.id));
              setDeleting([]);
              setDeleteError(null);
            } catch (failure) {
              setDeleteError(failureText(failure));
            }
          }}
        />
      ) : null}
    </>
  );
}

function ManageSplitViews({
  views,
  defaultId,
  fields,
  onDefault,
  onEdit,
  onDelete,
  onClose,
}: {
  views: readonly SplitView[];
  defaultId: string | null;
  fields: readonly FieldDefinition[];
  onDefault: (id: string | null) => void;
  onEdit: (view: SplitView) => void;
  onDelete: (views: readonly SplitView[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const userNames = useUserNames();
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const chosen = views.filter((view) => view.deletable && ticked.includes(view.id));
  const access = { only_me: "onlyMe", everyone: "everyone", selected: "selectedUsers" } as const;
  const cell = "px-3 py-2 text-left align-middle";
  const titleId = useId();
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
            {t("records.split.manage")}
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
          <table className="w-full text-sm text-text">
            <thead className="border-b border-border">
              <tr>
                <th className={cell}>{t("records.split.name")}</th>
                <th className={cell}>{t("records.split.basis")}</th>
                <th className={cell}>{t("records.kanban.sharedTo")}</th>
                <th className={cell}>{t("records.kanban.createdBy")}</th>
                <th className={cell}>{t("records.split.default")}</th>
                <th className={cell} />
              </tr>
            </thead>
            <tbody>
              {views.map((view) => (
                <tr key={view.id} className="border-b border-border">
                  <td className={cell}>
                    <Checkbox
                      label={view.name}
                      isDisabled={!view.deletable}
                      isSelected={ticked.includes(view.id)}
                      onChange={(on) =>
                        setTicked(on ? [...ticked, view.id] : ticked.filter((id) => id !== view.id))
                      }
                    />
                  </td>
                  <td className={cell}>
                    {view.basis === "criteria"
                      ? t("records.split.basisCriteria")
                      : (fields.find((field) => field.apiName === view.field)?.label ?? "—")}
                  </td>
                  <td className={cell}>{t(`common.customViews.${access[view.sharing.access]}`)}</td>
                  <td className={cell}>{userNames[view.createdBy] ?? "—"}</td>
                  <td className={cell}>
                    <input
                      type="checkbox"
                      aria-label={t("records.split.defaultOf", { name: view.name })}
                      checked={view.id === defaultId}
                      onChange={(event) => onDefault(event.target.checked ? view.id : null)}
                    />
                  </td>
                  <td className={cell}>
                    {view.editable ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("records.split.editTitle", { name: view.name })}
                        onPress={() => onEdit(view)}
                      >
                        <Icons.fieldEdit aria-hidden className="size-4" />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer className="custom-view-footer justify-end gap-2">
          <Button
            variant="secondary"
            isDisabled={chosen.length === 0}
            onPress={() => onDelete(chosen)}
          >
            {t("common.actions.delete")}
          </Button>
        </footer>
      </div>
    </TopAlignedModal>
  );
}
