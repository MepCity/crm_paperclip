"use client";

import type { ViewSharing } from "@crm/core/records";
import {
  HOME_QUEUE_VIEW,
  MAX_QUEUE_NAME,
  type QueueLayoutType,
  type WorkQueue,
  type WorkQueueEntry,
  type WorkQueueView,
} from "@crm/core/work-queues/types";
import { GripVertical } from "lucide-react";
import { type DragEvent, useState } from "react";
import { SharingFields } from "@/components/records/views/sharing-fields";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useToolPermission } from "@/lib/access/permissions";
import { dropped, moved, queueRows, shownSections } from "./layout";
import { QueueDialog } from "./queue-dialog";
import { useQueueLabel } from "./queue-row";
import { QueueWindow, RowActions, SaveButtons, useFailureText, useSaving } from "./queue-window";

/** Name and sharing of a queue view. */
export function QueueViewDialog({
  view,
  onSave,
  onClose,
}: {
  view?: WorkQueueView;
  onSave: (value: { name: string; sharing: ViewSharing }) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const mayShare = useToolPermission("manageViews");
  const [name, setName] = useState(view?.name ?? "");
  const [sharing, setSharing] = useState<ViewSharing>(
    view?.sharing ?? { access: "only_me", userIds: [], roleIds: [] },
  );
  const saving = useSaving();
  function save() {
    if (!name.trim()) return saving.setError(t("modules.workqueue.queues.errors.name"));
    if (sharing.access === "selected" && !sharing.userIds.length && !sharing.roleIds.length)
      return saving.setError(t("modules.workqueue.queues.errors.subjects"));
    void saving.run(() => onSave({ name: name.trim(), sharing }));
  }
  return (
    <QueueWindow
      title={
        view
          ? t("modules.workqueue.queues.editView", { name: view.name })
          : t("modules.workqueue.queues.newView")
      }
      error={saving.error}
      onClose={onClose}
      footer={<SaveButtons pending={saving.pending} onCancel={onClose} onSave={save} />}
    >
      <TextField
        label={t("modules.workqueue.queues.viewName")}
        value={name}
        onChange={setName}
        maxLength={MAX_QUEUE_NAME}
        autoFocus
        isRequired
      />
      {mayShare ? (
        <>
          <SharingFields sharing={sharing} onChange={setSharing} disabled={saving.pending} />
          <p className="text-sm text-text-muted">{t("modules.workqueue.queues.sharingHint")}</p>
        </>
      ) : null}
    </QueueWindow>
  );
}

/** Starts and ends a drag on the same kind of row; `at` is the row that is on the move. */
interface Drag {
  kind: string;
  at: number;
}

/** The reader's layout, and the order, visibility, names and basis of the queues of one view. */
export function CustomizeQueuesDialog({
  view,
  name,
  hidden,
  layout: storedLayout,
  onSave,
  onClose,
}: {
  view: WorkQueueView;
  name: string;
  /** Ids of the queues of this view that the reader hides. */
  hidden: readonly string[];
  layout: QueueLayoutType;
  /** `queues` only when the view itself changed, `layout` only when the reader chose another. */
  onSave: (change: {
    hidden: readonly string[];
    queues?: readonly WorkQueueEntry[];
    layout?: QueueLayoutType;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const label = useQueueLabel();
  const saving = useSaving();
  const [queues, setQueues] = useState<readonly WorkQueueEntry[] | null>(null);
  const [off, setOff] = useState(hidden);
  const [layout, setLayout] = useState(storedLayout);
  const [editing, setEditing] = useState<WorkQueue | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [before] = useState(() => JSON.stringify(queueRows(view).map((row) => row.entry)));
  const sections = shownSections(queueRows(queues ? { ...view, queues } : view), layout);
  const store = (next: typeof sections) =>
    setQueues(next.flatMap((section) => section.rows.map((row) => row.entry)));
  const reordered = queues !== null && JSON.stringify(queues) !== before;
  const changed =
    reordered ||
    layout !== storedLayout ||
    off.length !== hidden.length ||
    off.some((id) => !hidden.includes(id));
  /** The row can be picked up by its handle and dropped on a row of the same kind. */
  const dragging = (kind: string, at: number, onDrop: (from: number) => void) =>
    view.editable
      ? {
          draggable: true,
          onDragStart: (event: DragEvent) => {
            event.stopPropagation();
            event.dataTransfer.effectAllowed = "move";
            setDrag({ kind, at });
          },
          onDragEnd: () => setDrag(null),
          onDragOver: (event: DragEvent) => {
            if (drag?.kind === kind) event.preventDefault();
          },
          onDrop: (event: DragEvent) => {
            if (drag?.kind !== kind) return;
            event.preventDefault();
            event.stopPropagation();
            if (drag.at !== at) onDrop(drag.at);
            setDrag(null);
          },
        }
      : {};
  return (
    <QueueWindow
      title={t("modules.workqueue.queues.customizeTitle", { name })}
      error={saving.error}
      onClose={onClose}
      footer={
        <SaveButtons
          pending={saving.pending}
          disabled={!changed}
          onCancel={onClose}
          onSave={() =>
            void saving.run(() =>
              onSave({
                hidden: off,
                ...(reordered && queues ? { queues } : {}),
                ...(layout === storedLayout ? {} : { layout }),
              }),
            )
          }
        />
      }
    >
      <RadioGroup
        label={t("modules.workqueue.queues.layout")}
        orientation="horizontal"
        value={layout}
        onChange={(value) => setLayout(value as QueueLayoutType)}
        options={[
          { value: "category", label: t("modules.workqueue.queues.layoutCategory") },
          { value: "list", label: t("modules.workqueue.queues.layoutList") },
        ]}
      />
      <p className="text-sm text-text-muted">
        {view.editable ? null : `${t("modules.workqueue.queues.notYours")} `}
        {t("modules.workqueue.queues.customizeHint")}
      </p>
      {sections.length === 0 ? <p>{t("modules.workqueue.queues.noQueues")}</p> : null}
      {sections.map((section, at) => {
        const sectionName = section.module ? display.getModulePlural(section.module) : name;
        return (
          <section
            key={section.module}
            aria-label={sectionName}
            {...(section.module
              ? dragging("section", at, (from) => store(dropped(sections, from, at)))
              : {})}
          >
            {section.module ? (
              <div className="flex items-center border-b border-border">
                {view.editable ? <DragHandle /> : null}
                <h3 className="font-semibold">{sectionName}</h3>
                {view.editable ? (
                  <RowActions
                    name={sectionName}
                    first={at === 0}
                    last={at === sections.length - 1}
                    onMove={(by) => store(moved(sections, at, by))}
                  />
                ) : null}
              </div>
            ) : null}
            <ul>
              {section.rows.map((row, index) => {
                const rowName = label(row);
                const { made } = row;
                const replaceRows = (rows: typeof section.rows) =>
                  store(sections.map((other) => (other === section ? { ...other, rows } : other)));
                return (
                  <li
                    key={row.id}
                    className="flex items-center gap-2 py-1"
                    {...dragging(`rows ${section.module}`, index, (from) =>
                      replaceRows(dropped(section.rows, from, index)),
                    )}
                  >
                    {view.editable ? <DragHandle /> : null}
                    <label className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={t("modules.workqueue.queues.show", { name: rowName })}
                        checked={!off.includes(row.id)}
                        onChange={(event) =>
                          setOff(
                            event.target.checked
                              ? off.filter((id) => id !== row.id)
                              : [...off, row.id],
                          )
                        }
                      />
                      <span className="truncate">{rowName}</span>
                    </label>
                    {view.editable ? (
                      <RowActions
                        name={rowName}
                        first={index === 0}
                        last={index === section.rows.length - 1}
                        onMove={(by) => replaceRows(moved(section.rows, index, by))}
                        {...(made
                          ? {
                              onEdit: () => setEditing(made),
                              onDelete: () =>
                                replaceRows(section.rows.filter((other) => other !== row)),
                            }
                          : {})}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {editing ? (
        <QueueDialog
          queue={editing}
          onClose={() => setEditing(null)}
          onSave={async ([edited]) => {
            const all = sections.flatMap((section) => section.rows.map((row) => row.entry));
            if (edited)
              setQueues(
                all.map((entry) => ("id" in entry && entry.id === edited.id ? edited : entry)),
              );
            setEditing(null);
          }}
        />
      ) : null}
    </QueueWindow>
  );
}

const DragHandle = () => (
  <GripVertical aria-hidden className="size-4 shrink-0 cursor-grab text-text-muted" />
);

/** Every queue view the reader has: order and visibility are their own, the rest needs rights. */
export function ManageQueueViewsDialog({
  views,
  nameOf,
  hiddenViews,
  ownerNames,
  onOrder,
  onHidden,
  onNew,
  onEdit,
  onDelete,
  onClose,
}: {
  views: readonly WorkQueueView[];
  nameOf: (view: WorkQueueView) => string;
  hiddenViews: readonly string[];
  ownerNames: Readonly<Record<string, string>>;
  onOrder: (ids: readonly string[]) => Promise<void>;
  onHidden: (ids: readonly string[]) => Promise<void>;
  onNew: () => void;
  onEdit: (view: WorkQueueView) => void;
  onDelete: (view: WorkQueueView) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const failureText = useFailureText();
  const saving = useSaving();
  const [order, setOrder] = useState(() => views.map((view) => view.id));
  const [off, setOff] = useState(hiddenViews);
  const [deleting, setDeleting] = useState<WorkQueueView | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const rows = order.flatMap((id) => views.find((view) => view.id === id) ?? []);
  const access = { only_me: "onlyMe", everyone: "everyone", selected: "selectedUsers" } as const;
  const cell = "px-3 py-2 text-left align-middle";
  return (
    <QueueWindow
      title={t("modules.workqueue.queues.manageViews")}
      error={saving.error}
      onClose={onClose}
      footer={
        <Button variant="secondary" onPress={onNew}>
          {t("modules.workqueue.queues.newView")}
        </Button>
      }
    >
      <table className="w-full text-sm text-text">
        <thead className="border-b border-border">
          <tr>
            <th className={cell}>{t("modules.workqueue.queues.viewColumn")}</th>
            <th className={cell}>{t("modules.workqueue.queues.sharedTo")}</th>
            <th className={cell}>{t("modules.workqueue.queues.createdBy")}</th>
            <th className={cell}>{t("modules.workqueue.queues.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((view, index) => {
            const name = nameOf(view);
            const home = view.id === HOME_QUEUE_VIEW;
            return (
              <tr key={view.id} className="border-b border-border">
                <td className={cell}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={t("modules.workqueue.queues.show", { name })}
                      // One view always stays, so that the page has something to open.
                      disabled={home || saving.pending}
                      checked={home || !off.includes(view.id)}
                      onChange={(event) => {
                        const next = event.target.checked
                          ? off.filter((id) => id !== view.id)
                          : [...off, view.id];
                        setOff(next);
                        void saving.run(() => onHidden(next));
                      }}
                    />
                    {name}
                  </label>
                </td>
                <td className={cell}>{t(`common.customViews.${access[view.sharing.access]}`)}</td>
                <td className={cell}>{ownerNames[view.createdBy] ?? "—"}</td>
                <td className={cell}>
                  <RowActions
                    name={name}
                    first={index === 0 || saving.pending}
                    last={index === rows.length - 1 || saving.pending}
                    onMove={(by) => {
                      const next = moved(
                        rows.map((row) => row.id),
                        index,
                        by,
                      );
                      setOrder(next);
                      void saving.run(() => onOrder(next));
                    }}
                    {...(view.editable && !home
                      ? {
                          onEdit: () => onEdit(view),
                          onDelete: () => {
                            setDeleteError(null);
                            setDeleting(view);
                          },
                        }
                      : {})}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {deleting ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={t("modules.workqueue.queues.deleteViewTitle")}
          message={t("modules.workqueue.queues.deleteViewMessage", { name: deleting.name })}
          confirmLabel={t("modules.workqueue.queues.deleteView")}
          cancelLabel={t("common.actions.cancel")}
          tone="danger"
          errorMessage={deleteError}
          onConfirm={async () => {
            try {
              await onDelete(deleting);
              setDeleting(null);
            } catch (failure) {
              setDeleteError(failureText(failure));
            }
          }}
        />
      ) : null}
    </QueueWindow>
  );
}
