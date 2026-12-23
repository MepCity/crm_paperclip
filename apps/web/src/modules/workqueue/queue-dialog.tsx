"use client";

import type { ViewSharing } from "@crm/core/records";
import { MAX_QUEUE_NAME, type WorkQueue } from "@crm/core/work-queues/types";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { CustomViewDialog } from "@/components/records/views/custom-view-dialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { usePermissions } from "@/lib/access/permissions";
import { useModule, useUsers, useViews } from "@/lib/api/client/hooks";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { useOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { useModuleScreens } from "@/lib/made-modules-context";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { QueueWindow, SaveButtons, useSaving } from "./queue-window";

/** Makes or changes one queue: its name, its module and the list view it shows. */
export function QueueDialog({
  queue,
  module: section,
  sharing,
  onSave,
  onClose,
}: {
  queue?: WorkQueue;
  /** The section whose "+" was used. */
  module?: string;
  /** Of the queue view; a new criterion starts with the same people. */
  sharing: ViewSharing;
  onSave: (queue: WorkQueue) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const orgSlug = useOrgSlug();
  const queryClient = useQueryClient();
  const [module, setModule] = useState(queue?.module ?? section ?? "");
  const [viewId, setViewId] = useState(queue?.viewId ?? "");
  const [typedName, setTypedName] = useState<string | null>(queue?.name ?? null);
  const [creating, setCreating] = useState(false);
  const saving = useSaving();
  const views = useViews(module, { enabled: Boolean(module) });
  const metadata = useModule(module || "Leads");
  const users = useUsers();

  const modules = useModuleScreens()
    .filter((screen) => permissions?.modules[screen.apiName]?.view !== false)
    .map((screen) => ({
      id: screen.apiName,
      label: display.getModulePlural(screen.apiName, screen.pluralLabel),
    }));
  const english = resolveModuleScreenByApiName(module)?.pluralLabel ?? module;
  const plural = display.getModulePlural(module, english);
  const nameOf = (view: ViewSummary) => builtInViewLabel(view, english, plural, t);
  const chosen = views.data?.find((view) => view.id === viewId);
  // Until somebody types one, the queue is named like the list view it shows.
  const name = typedName ?? (chosen ? nameOf(chosen) : "");
  const groups = [
    { label: t("modules.workqueue.queues.ownViews"), own: true },
    { label: t("modules.workqueue.queues.readyViews"), own: false },
  ].map(({ label, own }) => ({
    label,
    views: (views.data ?? []).filter((view) => view.systemDefined !== own),
  }));

  function save() {
    if (!module || !chosen) return saving.setError(t("modules.workqueue.queues.errors.module"));
    if (!name.trim()) return saving.setError(t("modules.workqueue.queues.errors.name"));
    void saving.run(() =>
      onSave({ id: queue?.id ?? crypto.randomUUID(), name: name.trim(), module, viewId }),
    );
  }

  return (
    <QueueWindow
      title={
        queue
          ? t("modules.workqueue.queues.editQueue", { name: queue.name })
          : t("modules.workqueue.queues.newQueue")
      }
      error={saving.error}
      onClose={onClose}
      footer={<SaveButtons pending={saving.pending} onCancel={onClose} onSave={save} />}
    >
      <label className="block">
        <span className="mb-1 block">{t("modules.workqueue.queues.module")}</span>
        <select
          className={`${controlClass} w-full`}
          value={module}
          onChange={(event) => {
            setModule(event.target.value);
            setViewId("");
          }}
        >
          <option value="">{t("modules.workqueue.queues.chooseModule")}</option>
          {modules.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div>
        <label className="block">
          <span className="mb-1 block">{t("modules.workqueue.queues.listView")}</span>
          <select
            className={`${controlClass} w-full`}
            value={chosen ? viewId : ""}
            disabled={!views.data}
            onChange={(event) => setViewId(event.target.value)}
          >
            <option value="">{t("modules.workqueue.queues.chooseView")}</option>
            {groups.map((group) =>
              group.views.length ? (
                <optgroup key={group.label} label={group.label}>
                  {group.views.map((view) => (
                    <option key={view.id} value={view.id}>
                      {nameOf(view)}
                    </option>
                  ))}
                </optgroup>
              ) : null,
            )}
          </select>
        </label>
        {permissions?.tools.manageViews !== false ? (
          <div className="mt-2 flex items-center gap-3">
            <Button
              variant="secondary"
              isDisabled={!module || !metadata.data || !users.data}
              onPress={() => setCreating(true)}
            >
              <Icons.plus aria-hidden className="mr-1 size-4" />
              {t("modules.workqueue.queues.newCriterion")}
            </Button>
            <span className="text-sm text-text-muted">
              {t("modules.workqueue.queues.criterionHint")}
            </span>
          </div>
        ) : null}
      </div>
      <TextField
        label={t("modules.workqueue.queues.name")}
        value={name}
        onChange={setTypedName}
        maxLength={MAX_QUEUE_NAME}
        isRequired
      />
      {creating && metadata.data ? (
        <CustomViewDialog
          mode="create"
          module={module}
          fields={metadata.data.fields}
          initialSharing={sharing}
          users={(users.data ?? []).map((user) => ({ id: user.userId, name: user.name }))}
          onClose={() => setCreating(false)}
          onSaved={(view) => {
            // The new view is in the list at once; the list itself is read again behind it.
            queryClient.setQueryData<readonly ViewSummary[]>(
              apiKeys.views(orgSlug, module),
              (known) => [...(known ?? []).filter((other) => other.id !== view.id), view],
            );
            void queryClient.invalidateQueries({ queryKey: apiKeys.views(orgSlug, module) });
            setViewId(view.id);
            setCreating(false);
          }}
        />
      ) : null}
    </QueueWindow>
  );
}
