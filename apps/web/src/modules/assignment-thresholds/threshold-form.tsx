"use client";

import type { FieldDefinition } from "@crm/core/records";
import {
  type AssignmentThreshold,
  REDISTRIBUTION_UNITS,
  type RedistributionUnit,
  THRESHOLD_MODULES,
  THRESHOLD_PERIODS,
  type ThresholdInput,
  type ThresholdModule,
  type ThresholdPeriod,
} from "@crm/core/records/thresholds";
import { useRouter } from "next/navigation";
import { type ReactNode, useState, useTransition } from "react";
import {
  leaveOpenForms,
  useChanged,
  useUnsavedChanges,
} from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { MultiSelect } from "@/components/ui/multi-select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SelectItem } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { CriteriaRows, withRow } from "@/modules/automation-rules/condition-editor";
import { Choice, WholeNumber } from "@/modules/automation-rules/controls";
import {
  type ConditionDraft,
  conditionCriteria,
  conditionDraft,
} from "@/modules/automation-rules/draft";
import { Problems } from "@/modules/scoring-rules/problems";
import { type SaveResult, saveThreshold } from "./actions";
import type { Person } from "./people";
import { PeopleDialog } from "./people-dialog";

interface Span {
  amount: number | null;
  unit: RedistributionUnit;
}
interface Draft {
  module: ThresholdModule | "";
  active: boolean;
  period: ThresholdPeriod;
  users: readonly { userId: string; max: number | null }[];
  backlog: { ageDays: number | null; max: number | null; condition: ConditionDraft } | null;
  defaultAssigneeId: string;
  exemption: ConditionDraft | null;
  applyTo: { workflow: boolean; api: boolean };
  redistribution: {
    every: Span;
    to: "rule" | "user";
    longest: Span;
    after: "rule" | "users";
    userIds: readonly string[];
    field: string;
    order: "asc" | "desc";
  } | null;
}
const NO_ROWS: ConditionDraft = { all: false, rows: [], pattern: "" };
const NEW: Draft = {
  module: "",
  active: true,
  period: "day",
  users: [],
  backlog: null,
  defaultAssigneeId: "",
  exemption: null,
  applyTo: { workflow: true, api: true },
  redistribution: null,
};

function draftOf(threshold: AssignmentThreshold): Draft {
  const { module, active, period, users, defaultAssigneeId, applyTo } = threshold;
  const { backlog, exemption, redistribution } = threshold;
  return {
    module,
    active,
    period,
    users,
    defaultAssigneeId,
    applyTo,
    backlog: backlog && {
      ageDays: backlog.ageDays,
      max: backlog.max,
      condition: backlog.criteria ? conditionDraft(backlog.criteria) : NO_ROWS,
    },
    exemption: exemption && conditionDraft(exemption),
    redistribution: redistribution && {
      every: redistribution.every,
      to: redistribution.to,
      longest: redistribution.longest,
      after: redistribution.after.kind,
      userIds: redistribution.after.kind === "users" ? redistribution.after.userIds : [],
      field: redistribution.orderBy?.field ?? "",
      order: redistribution.orderBy?.order ?? "asc",
    },
  };
}

function inputOf({ backlog, exemption, redistribution, ...rest }: Draft): ThresholdInput {
  return {
    ...rest,
    backlog: backlog && {
      ageDays: backlog.ageDays,
      max: backlog.max,
      criteria: backlog.condition.rows.length ? conditionCriteria(backlog.condition) : null,
    },
    exemption: exemption && conditionCriteria(exemption),
    redistribution: redistribution && {
      every: redistribution.every,
      to: redistribution.to,
      longest: redistribution.longest,
      after:
        redistribution.after === "rule"
          ? { kind: "rule" }
          : { kind: "users", userIds: redistribution.userIds },
      orderBy: redistribution.field
        ? { field: redistribution.field, order: redistribution.order }
        : null,
    },
    // The server checks what is still empty here.
  } as ThresholdInput;
}

const positive = (value: number | null) => value !== null && value >= 1;
/** Everything the form marks as required has a value. */
const complete = ({ module, users, defaultAssigneeId, backlog, redistribution }: Draft) =>
  Boolean(module && users.length && defaultAssigneeId) &&
  users.every(({ max }) => positive(max)) &&
  (!backlog || (positive(backlog.ageDays) && positive(backlog.max))) &&
  (!redistribution ||
    (positive(redistribution.every.amount) &&
      positive(redistribution.longest.amount) &&
      (redistribution.after === "rule" || redistribution.userIds.length > 0)));

function SpanInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Span;
  onChange: (value: Span) => void;
}) {
  const t = useUiTranslations();
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm text-text-muted">{label}</legend>
      <div className="flex gap-2">
        <WholeNumber
          hideLabel
          min={1}
          label={t("thresholds.amountOf", { label })}
          value={value.amount}
          onChange={(amount) => onChange({ ...value, amount })}
        />
        <Choice
          hideLabel
          label={t("thresholds.unitOf", { label })}
          value={value.unit}
          options={REDISTRIBUTION_UNITS.map((id) => ({
            id,
            label: t(`thresholds.units.${id}`),
          }))}
          onChange={(unit) => onChange({ ...value, unit })}
        />
      </div>
    </fieldset>
  );
}

/** A part of the form that a switch opens. */
function Optional({
  label,
  hint,
  open,
  onOpen,
  children,
}: {
  label: string;
  hint: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className="space-y-4 rounded-lg border border-border p-5">
      <Switch label={label} description={hint} isSelected={open} onChange={onOpen} />
      {open && children}
    </section>
  );
}

export function ThresholdForm({
  orgSlug,
  threshold,
  fields,
  people,
}: {
  orgSlug: string;
  threshold?: AssignmentThreshold;
  /** Of every module a threshold can be for. */
  fields: Readonly<
    Record<string, { compared: readonly FieldDefinition[]; sorted: readonly FieldDefinition[] }>
  >;
  people: readonly Person[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [draft, setDraft] = useState<Draft>(() => (threshold ? draftOf(threshold) : NEW));
  const [choosing, setChoosing] = useState(false);
  const [result, setResult] = useState<SaveResult | null>(null);
  const [calling, setCalling] = useState(false);
  const [refreshing, refresh] = useTransition();
  const busy = calling || refreshing;
  const [changed, keep] = useChanged(draft);
  const unsaved = useUnsavedChanges(changed);
  const list = `/crm/${orgSlug}/settings/assignment-thresholds`;
  const { module, users, backlog, exemption, redistribution } = draft;
  const set = (patch: Partial<Draft>) => setDraft((now) => ({ ...now, ...patch }));
  const person = (id: string) =>
    people.find((one) => one.id === id)?.name ?? t("thresholds.unknown");
  const choices = { module, fields: fields[module]?.compared ?? [], users: people };
  const modules = THRESHOLD_MODULES.map((id) => ({ id, label: display.getModulePlural(id) }));
  const free = people.filter(({ id }) => !users.some(({ userId }) => userId === id));
  const save = async () => {
    setCalling(true);
    setResult(null);
    const outcome = await saveThreshold(
      orgSlug,
      inputOf(draft),
      threshold && { id: threshold.id, revision: threshold.revision },
    ).catch((): SaveResult => ({ status: "error", message: t("thresholds.error") }));
    setCalling(false);
    setResult(outcome);
    if (outcome.status !== "success") return;
    keep(draft);
    if (threshold) refresh(() => router.refresh());
    else void unsaved.settle().then(() => router.push(list));
  };
  const title = t(threshold ? "thresholds.editTitle" : "thresholds.create");
  const setPlan = (patch: Partial<NonNullable<Draft["redistribution"]>>) =>
    redistribution && set({ redistribution: { ...redistribution, ...patch } });
  return (
    <section
      aria-label={title}
      className="min-h-screen space-y-6 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {unsaved.dialog}
      <Link href={list}>{t("thresholds.back")}</Link>
      <h2 className="text-xl font-semibold text-text">{title}</h2>
      <Problems state={result} />
      {result?.status === "success" && threshold && (
        <p role="status" className="text-sm text-text">
          {t("thresholds.saved")}
        </p>
      )}
      {threshold ? (
        <p className="text-md text-text">
          <span className="text-text-muted">{t("thresholds.module")}: </span>
          {display.getModulePlural(threshold.module)}
        </p>
      ) : (
        <SearchableSelect
          label={t("thresholds.module")}
          className="max-w-sm"
          valueText={modules.find(({ id }) => id === module)?.label ?? t("thresholds.chooseModule")}
          options={modules}
          optionKey={({ id }) => id}
          optionText={({ label }) => label}
          selectedKey={module || null}
          onSelect={({ id }) =>
            // Conditions and the order name fields of the module.
            id !== module &&
            set({ module: id, exemption: null, backlog: null, redistribution: null })
          }
          searchLabel={t("thresholds.chooseModule")}
          panelTitle={t("thresholds.module")}
        >
          {({ id, label }) => <SelectItem id={id}>{label}</SelectItem>}
        </SearchableSelect>
      )}
      {module && (
        <div className="space-y-3">
          <p className="text-md text-text">{t("thresholds.chooseUsersText")}</p>
          <Button variant="secondary" onPress={() => setChoosing(true)}>
            {t(users.length ? "thresholds.changeUsers" : "thresholds.chooseUsers")}
          </Button>
        </div>
      )}
      {module && users.length > 0 && (
        <>
          <Choice
            label={t("thresholds.per")}
            value={draft.period}
            options={THRESHOLD_PERIODS.map((id) => ({
              id,
              label: t(`thresholds.periods.${id}`),
            }))}
            onChange={(period) => set({ period })}
          />
          <p className="text-sm text-text-muted">{t("thresholds.periodHint")}</p>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm text-text-muted">{t("thresholds.maxLabel")}</legend>
            {users.map(({ userId, max }) => {
              const name = person(userId);
              return (
                <div key={userId} className="flex items-center gap-3">
                  <span className="w-60 truncate text-md text-text">{name}</span>
                  <WholeNumber
                    hideLabel
                    min={1}
                    label={t("thresholds.maxOf", { name })}
                    value={max}
                    onChange={(next) =>
                      set({
                        users: users.map((user) =>
                          user.userId === userId ? { userId, max: next } : user,
                        ),
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    aria-label={t("thresholds.removeUser", { name })}
                    onPress={() => set({ users: users.filter((user) => user.userId !== userId) })}
                  >
                    {t("criteria.remove")}
                  </Button>
                </div>
              );
            })}
          </fieldset>
          <Optional
            label={t("thresholds.backlog")}
            hint={t("thresholds.backlogHint")}
            open={backlog !== null}
            onOpen={(open) =>
              set({ backlog: open ? { ageDays: null, max: null, condition: NO_ROWS } : null })
            }
          >
            {backlog && (
              <>
                <WholeNumber
                  min={1}
                  label={t("thresholds.backlogAge")}
                  value={backlog.ageDays}
                  onChange={(ageDays) => set({ backlog: { ...backlog, ageDays } })}
                />
                <WholeNumber
                  min={1}
                  label={t("thresholds.backlogMax")}
                  value={backlog.max}
                  onChange={(max) => set({ backlog: { ...backlog, max } })}
                />
                <p className="text-sm text-text-muted">{t("thresholds.backlogCriteria")}</p>
                <CriteriaRows
                  optional
                  choices={choices}
                  draft={backlog.condition}
                  onChange={(condition) => set({ backlog: { ...backlog, condition } })}
                />
              </>
            )}
          </Optional>
          <div className="space-y-1">
            <Choice
              label={t("thresholds.defaultAssignee")}
              value={draft.defaultAssigneeId}
              options={[
                { id: "", label: t("thresholds.chooseAssignee") },
                ...free.map(({ id, name }) => ({ id, label: name })),
                ...(draft.defaultAssigneeId &&
                !free.some(({ id }) => id === draft.defaultAssigneeId)
                  ? [{ id: draft.defaultAssigneeId, label: person(draft.defaultAssigneeId) }]
                  : []),
              ]}
              onChange={(defaultAssigneeId) => set({ defaultAssigneeId })}
            />
            <p className="text-sm text-text-muted">{t("thresholds.defaultHint")}</p>
          </div>
          <Optional
            label={t("thresholds.exemption")}
            hint={t("thresholds.exemptionHint")}
            open={exemption !== null}
            onOpen={(open) => set({ exemption: open ? withRow(NO_ROWS) : null })}
          >
            {exemption && (
              <CriteriaRows
                choices={choices}
                draft={exemption}
                onChange={(next) => set({ exemption: next })}
              />
            )}
          </Optional>
          <fieldset className="space-y-3">
            <legend className="mb-1 text-md text-text">{t("thresholds.applies")}</legend>
            <p className="text-sm text-text-muted">{t("thresholds.appliesHint")}</p>
            <Switch
              label={t("thresholds.applyWorkflow")}
              isSelected={draft.applyTo.workflow}
              onChange={(workflow) => set({ applyTo: { ...draft.applyTo, workflow } })}
            />
            <Switch
              label={t("thresholds.applyApi")}
              isSelected={draft.applyTo.api}
              onChange={(api) => set({ applyTo: { ...draft.applyTo, api } })}
            />
          </fieldset>
          <Optional
            label={t("thresholds.redistribution")}
            hint={t("thresholds.redistributionHint")}
            open={redistribution !== null}
            onOpen={(open) =>
              set({
                redistribution: open
                  ? {
                      every: { amount: 1, unit: "hours" },
                      to: "rule",
                      longest: { amount: 1, unit: "days" },
                      after: "rule",
                      userIds: [],
                      field: "",
                      order: "asc",
                    }
                  : null,
              })
            }
          >
            {redistribution && (
              <>
                <SpanInput
                  label={t("thresholds.every")}
                  value={redistribution.every}
                  onChange={(every) => setPlan({ every })}
                />
                <Choice
                  label={t("thresholds.to")}
                  value={redistribution.to}
                  options={[
                    { id: "rule", label: t("thresholds.toRule") },
                    { id: "user", label: t("thresholds.toUser") },
                  ]}
                  onChange={(to) => setPlan({ to })}
                />
                <SpanInput
                  label={t("thresholds.longest")}
                  value={redistribution.longest}
                  onChange={(longest) => setPlan({ longest })}
                />
                <Choice
                  label={t("thresholds.after")}
                  value={redistribution.after}
                  options={[
                    { id: "rule", label: t("thresholds.afterRule") },
                    { id: "users", label: t("thresholds.afterUsers") },
                  ]}
                  onChange={(after) => setPlan({ after })}
                />
                {redistribution.after === "users" && (
                  <MultiSelect
                    variant="users"
                    showLabel
                    label={t("thresholds.afterPeople")}
                    placeholder={t("thresholds.chooseUsers")}
                    options={people.map(({ id, name, email }) => ({
                      id,
                      label: name,
                      detail: email,
                    }))}
                    value={redistribution.userIds}
                    onChange={(userIds) => setPlan({ userIds })}
                  />
                )}
                <div className="flex flex-wrap items-end gap-3">
                  <Choice
                    label={t("thresholds.order")}
                    value={redistribution.field}
                    options={[
                      { id: "", label: t("thresholds.fifo") },
                      ...(fields[module]?.sorted ?? []).map((field) => ({
                        id: field.apiName,
                        label: display.getFieldLabel(module, field),
                      })),
                    ]}
                    onChange={(field) => setPlan({ field })}
                  />
                  {redistribution.field && (
                    <Choice
                      label={t("thresholds.direction")}
                      value={redistribution.order}
                      options={[
                        { id: "asc", label: t("thresholds.asc") },
                        { id: "desc", label: t("thresholds.desc") },
                      ]}
                      onChange={(order) => setPlan({ order })}
                    />
                  )}
                </div>
              </>
            )}
          </Optional>
          <Switch
            label={t("thresholds.active")}
            isSelected={draft.active}
            onChange={(active) => set({ active })}
          />
        </>
      )}
      <div className="sticky bottom-0 flex gap-3 border-t border-border bg-surface py-4">
        <Button isDisabled={busy || !changed || !complete(draft)} onPress={save}>
          {t(busy ? "thresholds.saving" : "thresholds.save")}
        </Button>
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => leaveOpenForms(() => router.push(list))}
        >
          {t("thresholds.cancel")}
        </Button>
      </div>
      {choosing && (
        <PeopleDialog
          people={people.filter(({ id }) => id !== draft.defaultAssigneeId)}
          value={users.map(({ userId }) => userId)}
          onClose={() => setChoosing(false)}
          onChoose={(ids) => {
            set({
              users: ids.map(
                (userId) => users.find((user) => user.userId === userId) ?? { userId, max: null },
              ),
            });
            setChoosing(false);
          }}
        />
      )}
    </section>
  );
}
