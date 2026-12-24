"use client";

import { criteriaFromPattern } from "@crm/core/records";
import {
  MAX_QUEUE_CRITERIA,
  MAX_QUEUE_NAME,
  MAX_QUEUE_SPAN,
  QUEUE_DATE_COMPARATORS,
  QUEUE_DATE_UNITS,
  type QueueDate,
  type WorkQueue,
  type WorkQueueEntry,
} from "@crm/core/work-queues/types";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  isDayField,
  isRowComplete,
  leafFromRow,
  patternDraft,
} from "@/components/records/criteria/criteria-draft";
import { PatternEditor } from "@/components/records/views/pattern-editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { builtInViewLabel } from "@/i18n/record-labels";
import { moduleAllows } from "@/lib/access/module-allows";
import { usePermissions } from "@/lib/access/permissions";
import { useModule, useUsers, useViews } from "@/lib/api/client/hooks";
import type { ViewSummary } from "@/lib/api/client/http-record-service";
import { useFormat } from "@/lib/format-context";
import { useModuleScreens } from "@/lib/made-modules-context";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import { QueueWindow, SaveButtons, useSaving } from "./queue-window";
import { isSuggestedAdded, suggestedAsQueue, suggestedQueues } from "./suggested";

type BasisKind = "view" | "date" | "criteria";
type OwnerKind = "me" | "all" | "user";

const DEFAULT_DATE = { field: "", comparator: "in_last", unit: "days" } as const;

/** Makes or changes one queue: its module, what it is based on, its name and whose records. */
export function QueueDialog({
  queue,
  module: section,
  existing = [],
  onSave,
  onClose,
}: {
  queue?: WorkQueue;
  /** The section whose "+" was used. */
  module?: string;
  /** Already in the queue view; a suggested queue is offered once. */
  existing?: readonly WorkQueueEntry[];
  /** More than one only when several suggested queues are added. */
  onSave: (queues: readonly WorkQueue[]) => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const { timeZone } = useFormat();
  const [suggesting, setSuggesting] = useState(false);
  const [module, setModule] = useState(queue?.module ?? section ?? "");
  const [basis, setBasis] = useState<BasisKind>(
    queue?.date ? "date" : queue?.criteria ? "criteria" : "view",
  );
  const [viewId, setViewId] = useState(queue?.viewId ?? "");
  const [date, setDate] = useState<Omit<QueueDate, "count">>(queue?.date ?? DEFAULT_DATE);
  const [count, setCount] = useState(String(queue?.date?.count ?? 1));
  const [stored, setStored] = useState(() => patternDraft(queue?.criteria ?? null, timeZone));
  const [criteria, setCriteria] = useState(stored);
  const [patternOpen, setPatternOpen] = useState(false);
  const [owner, setOwner] = useState<OwnerKind>(
    !queue || queue.owner === "me" ? "me" : queue.owner ? "user" : "all",
  );
  const [userId, setUserId] = useState(typeof queue?.owner === "object" ? queue.owner.userId : "");
  const [typedName, setTypedName] = useState<string | null>(queue?.name ?? null);
  const saving = useSaving();
  const views = useViews(module, { enabled: Boolean(module) });
  const metadata = useModule(module || "Leads");
  const users = useUsers();

  const modules = useModuleScreens()
    .filter((screen) => moduleAllows(permissions, screen.apiName, "view"))
    .map((screen) => ({
      id: screen.apiName,
      label: display.getModulePlural(screen.apiName, screen.pluralLabel),
    }));
  const english = resolveModuleScreenByApiName(module)?.pluralLabel ?? module;
  const plural = display.getModulePlural(module, english);
  const nameOf = (view: ViewSummary) => builtInViewLabel(view, english, plural, t);
  const chosen = views.data?.find((view) => view.id === viewId);
  const fields = (module && metadata.data?.fields) || [];
  const dateFields = fields.filter((field) => field.views.view && isDayField(field));
  const dateField = dateFields.find((field) => field.apiName === date.field);
  // Hours do not exist on a date.
  const units = QUEUE_DATE_UNITS.filter(
    (unit) => unit !== "hours" || dateField?.dataType !== "date",
  );
  // Until somebody types one, the queue is named like the list view it shows.
  const name = typedName ?? (basis === "view" && chosen ? nameOf(chosen) : "");
  const groups = [
    { label: t("modules.workqueue.queues.ownViews"), own: true },
    { label: t("modules.workqueue.queues.readyViews"), own: false },
  ].map(({ label, own }) => ({
    label,
    views: (views.data ?? []).filter((view) => view.systemDefined !== own),
  }));

  function chooseModule(next: string) {
    const none = patternDraft(null, timeZone);
    setModule(next);
    setViewId("");
    setDate(DEFAULT_DATE);
    setStored(none);
    setCriteria(none);
    setPatternOpen(false);
  }

  /** What the queue is based on, or what is still missing. */
  function chosenBasis(): Pick<WorkQueue, "viewId" | "date" | "criteria"> | string {
    if (!module) return t("modules.workqueue.queues.errors.module");
    if (basis === "view") return chosen ? { viewId } : t("modules.workqueue.queues.errors.view");
    if (basis === "date") {
      const amount = Number(count);
      if (!dateField) return t("modules.workqueue.queues.errors.dateField");
      if (!Number.isInteger(amount) || amount < 1 || amount > MAX_QUEUE_SPAN)
        return t("modules.workqueue.queues.errors.count", { max: MAX_QUEUE_SPAN });
      return { date: { ...date, count: amount } };
    }
    if (!criteria.rows.length) return t("modules.workqueue.queues.errors.criteria");
    return criteria.rows.every((row) => stored.rows.includes(row) || isRowComplete(row, fields))
      ? { criteria: criteriaFromPattern(criteria.rows.map(leafFromRow), criteria.pattern) }
      : t("criteria.incomplete");
  }
  function save() {
    const value = chosenBasis();
    if (typeof value === "string") return saving.setError(value);
    if (!name.trim()) return saving.setError(t("modules.workqueue.queues.errors.name"));
    if (owner === "user" && !userId)
      return saving.setError(t("modules.workqueue.queues.errors.user"));
    void saving.run(() =>
      onSave([
        {
          id: queue?.id ?? crypto.randomUUID(),
          name: name.trim(),
          module,
          ...value,
          ...(owner === "all" ? {} : { owner: owner === "me" ? owner : { userId } }),
        },
      ]),
    );
  }

  if (suggesting)
    return (
      <SuggestedQueues
        existing={existing}
        onSave={onSave}
        onBack={() => setSuggesting(false)}
        onClose={onClose}
      />
    );
  return (
    <QueueWindow
      title={
        queue
          ? t("modules.workqueue.queues.editQueue", { name: queue.name })
          : t("modules.workqueue.queues.newQueue")
      }
      error={saving.error}
      onClose={onClose}
      footer={
        <SaveButtons
          pending={saving.pending}
          disabled={patternOpen}
          onCancel={onClose}
          onSave={save}
        />
      }
    >
      {queue ? null : (
        <Button variant="ghost" className="self-start" onPress={() => setSuggesting(true)}>
          {t("modules.workqueue.suggested.title")}
          <Icons.chevronRight aria-hidden className="ml-1 size-4" />
        </Button>
      )}
      <label className="block">
        <span className="mb-1 block">{t("modules.workqueue.queues.module")}</span>
        <select
          className={`${controlClass} w-full`}
          value={module}
          onChange={(event) => chooseModule(event.target.value)}
        >
          <option value="">{t("modules.workqueue.queues.chooseModule")}</option>
          {modules.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <RadioGroup
        label={t("modules.workqueue.queues.basis")}
        orientation="horizontal"
        value={basis}
        onChange={(value) => setBasis(value as BasisKind)}
        options={[
          { value: "view", label: t("modules.workqueue.queues.listView") },
          { value: "date", label: t("modules.workqueue.queues.dateField") },
          { value: "criteria", label: t("modules.workqueue.queues.criteria") },
        ]}
      />
      {basis === "view" ? (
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
      ) : null}
      {basis === "date" ? (
        <div className="flex flex-wrap gap-2">
          <select
            aria-label={t("modules.workqueue.queues.dateField")}
            className={controlClass}
            value={date.field}
            disabled={!module}
            onChange={(event) => {
              const next = dateFields.find((field) => field.apiName === event.target.value);
              setDate({
                ...date,
                field: event.target.value,
                unit: next?.dataType === "date" && date.unit === "hours" ? "days" : date.unit,
              });
            }}
          >
            <option value="">{t("modules.workqueue.queues.chooseDateField")}</option>
            {dateFields.map((field) => (
              <option key={field.apiName} value={field.apiName}>
                {display.getFieldLabel(module, field)}
              </option>
            ))}
          </select>
          <select
            aria-label={t("modules.workqueue.queues.dateComparator")}
            className={controlClass}
            value={date.comparator}
            onChange={(event) =>
              setDate({ ...date, comparator: event.target.value as QueueDate["comparator"] })
            }
          >
            {QUEUE_DATE_COMPARATORS.map((comparator) => (
              <option key={comparator} value={comparator}>
                {t(`modules.workqueue.queues.dateComparators.${comparator}`)}
              </option>
            ))}
          </select>
          <input
            aria-label={t("modules.workqueue.queues.dateCount")}
            className={`${controlClass} w-20`}
            inputMode="numeric"
            maxLength={3}
            value={count}
            onChange={(event) => setCount(event.target.value.replace(/\D/g, ""))}
          />
          <select
            aria-label={t("modules.workqueue.queues.dateUnit")}
            className={controlClass}
            value={date.unit}
            onChange={(event) =>
              setDate({ ...date, unit: event.target.value as QueueDate["unit"] })
            }
          >
            {units.map((unit) => (
              <option key={unit} value={unit}>
                {t(`modules.workqueue.queues.dateUnits.${unit}`)}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {basis === "criteria" ? (
        module && metadata.data ? (
          <PatternEditor
            key={module}
            module={module}
            fields={fields}
            users={(users.data ?? []).map((user) => ({ id: user.userId, name: user.name }))}
            draft={criteria}
            maxRows={MAX_QUEUE_CRITERIA}
            onChange={setCriteria}
            onEditingPattern={setPatternOpen}
          />
        ) : (
          <p className="text-sm text-text-muted">{t("modules.workqueue.queues.chooseModule")}</p>
        )
      ) : null}
      <TextField
        label={t("modules.workqueue.queues.name")}
        placeholder={t("modules.workqueue.queues.namePlaceholder")}
        value={name}
        onChange={setTypedName}
        maxLength={MAX_QUEUE_NAME}
        isRequired
      />
      <RadioGroup
        label={t("modules.workqueue.queues.owner")}
        orientation="horizontal"
        value={owner}
        onChange={(value) => setOwner(value as OwnerKind)}
        options={[
          { value: "me", label: t("modules.workqueue.queues.ownerMe") },
          { value: "all", label: t("modules.workqueue.queues.ownerAll") },
          { value: "user", label: t("modules.workqueue.queues.ownerUser") },
        ]}
      />
      {owner === "user" ? (
        <select
          aria-label={t("modules.workqueue.queues.ownerUser")}
          className={controlClass}
          value={userId}
          onChange={(event) => setUserId(event.target.value)}
        >
          <option value="">{t("modules.workqueue.queues.chooseUser")}</option>
          {(users.data ?? []).map((user) => (
            <option key={user.userId} value={user.userId}>
              {user.name}
            </option>
          ))}
        </select>
      ) : null}
    </QueueWindow>
  );
}

function SuggestedQueues({
  existing,
  onSave,
  onBack,
  onClose,
}: {
  existing: readonly WorkQueueEntry[];
  onSave: (queues: readonly WorkQueue[]) => Promise<void>;
  onBack: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const permissions = usePermissions();
  const saving = useSaving();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const offered = suggestedQueues.filter(({ basis }) =>
    moduleAllows(permissions, basis.module, "view"),
  );
  return (
    <QueueWindow
      title={t("modules.workqueue.suggested.title")}
      error={saving.error}
      onClose={onClose}
      footer={
        <SaveButtons
          pending={saving.pending}
          disabled={chosen.length === 0}
          label={t("modules.workqueue.suggested.add")}
          onCancel={onBack}
          onSave={() =>
            void saving.run(() =>
              onSave(
                offered
                  .filter(({ id }) => chosen.includes(id))
                  .map((suggested) => suggestedAsQueue(suggested, t(suggested.nameKey))),
              ),
            )
          }
        />
      }
    >
      <p className="text-sm text-text-muted">
        {t("modules.workqueue.suggested.total", { count: offered.length })}
      </p>
      <ul className="flex flex-col gap-3">
        {offered.map((suggested) => {
          const added = isSuggestedAdded(suggested, existing);
          return (
            <li key={suggested.id} className="flex items-center gap-2">
              <Checkbox
                label={t(suggested.nameKey)}
                isSelected={added || chosen.includes(suggested.id)}
                isDisabled={added || saving.pending}
                onChange={(on) =>
                  setChosen(
                    on ? [...chosen, suggested.id] : chosen.filter((id) => id !== suggested.id),
                  )
                }
              />
              {added ? (
                <span className="text-sm text-text-muted">
                  {t("modules.workqueue.suggested.added")}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </QueueWindow>
  );
}
