"use client";

import type { Criteria } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  type CriteriaDraft,
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
  newRow,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModule } from "@/lib/api/client/hooks";
import { ApiProvider } from "@/lib/api/client/provider";
import { useFormat } from "@/lib/format-context";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { fetchApproverOptions, fetchProcess, saveProcess } from "./api";
import { ApproverPicker } from "./approver-picker";
import { errorText } from "./error-text";
import { FieldUpdatesEditor, type UpdateDraft } from "./field-updates-editor";
import { PROCESS_MODULES } from "./modules";
import type {
  ApprovalProcess,
  ApproverOptions,
  FieldUpdateAction,
  ProcessKind,
  ProcessStep,
  ProcessTrigger,
} from "./types";

const MAX_STEPS = 5;
type StepDraft = ProcessStep & { id: number };

export interface ProcessFormProps {
  orgSlug: string;
  kind: ProcessKind;
  processId?: string | undefined;
}

export const processListPath = (orgSlug: string, kind: ProcessKind) =>
  `/crm/${orgSlug}/settings/${kind}-processes`;

/** The settings area has no record API context of its own, so the form brings it. */
export function ProcessFormScreen(props: ProcessFormProps) {
  return (
    <ApiProvider key={props.orgSlug} orgSlug={props.orgSlug}>
      <ProcessFormLoader {...props} />
    </ApiProvider>
  );
}

function ProcessFormLoader({ orgSlug, kind, processId }: ProcessFormProps) {
  const t = useUiTranslations();
  const [data, setData] = useState<{
    options: ApproverOptions;
    process: ApprovalProcess | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` repeats the same read, `t` only words it.
  useEffect(() => {
    let current = true;
    setError(null);
    setData(null);
    Promise.all([
      fetchApproverOptions(orgSlug),
      processId ? fetchProcess(orgSlug, kind, processId) : null,
    ])
      .then(([options, process]) => current && setData({ options, process }))
      .catch((reason) => current && setError(errorText(reason, t("approvals.loadError"))));
    return () => {
      current = false;
    };
  }, [orgSlug, kind, processId, attempt]);
  if (error)
    return (
      <div className="space-y-3">
        <ErrorBox>{error}</ErrorBox>
        <Button variant="secondary" onPress={() => setAttempt((n) => n + 1)}>
          {t("approvals.retry")}
        </Button>
      </div>
    );
  if (!data)
    return (
      <div role="status" className="flex items-center justify-center py-20 text-text-muted">
        <Icons.spinner className="mr-2 size-6 animate-spin" />
        <span>{t("approvals.loading")}</span>
      </div>
    );
  return <ProcessForm orgSlug={orgSlug} kind={kind} {...data} />;
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="rounded-md border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800"
    >
      {children}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="space-y-4 rounded-lg border border-border bg-surface p-5"
    >
      <h2 className="border-b border-border pb-2 text-base font-semibold text-text">{title}</h2>
      {children}
    </section>
  );
}

const updateDrafts = (updates: readonly FieldUpdateAction[] = []): UpdateDraft[] =>
  updates.map((update, index) => ({ id: index + 1, field: update.field, value: update.value }));
const updateActions = (updates: readonly UpdateDraft[]) =>
  updates.map((update) => ({
    kind: "field_update" as const,
    field: update.field,
    value: update.value as FieldUpdateAction["value"],
  }));

function ProcessForm({
  orgSlug,
  kind,
  options,
  process,
}: {
  orgSlug: string;
  kind: ProcessKind;
  options: ApproverOptions;
  process: ApprovalProcess | null;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(PROCESS_MODULES);
  const router = useRouter();
  const [name, setName] = useState(process?.name ?? "");
  const [module, setModule] = useState<string>(process?.module ?? PROCESS_MODULES[0]);
  const [trigger, setTrigger] = useState<ProcessTrigger>(process?.trigger ?? "create_or_edit");
  const [active, setActive] = useState(process?.active ?? true);
  const [filtered, setFiltered] = useState(process?.criteria.kind === "criteria");
  const stored: Criteria | null =
    process?.criteria.kind === "criteria" ? process.criteria.criteria : null;
  // Null: the stored conditions are nested and stay as they are until new ones are chosen.
  const { timeZone } = useFormat();
  const [draft, setDraft] = useState<CriteriaDraft | null>(() =>
    draftFromCriteria(stored, timeZone),
  );
  const [steps, setSteps] = useState<StepDraft[]>(
    () =>
      process?.steps.map((step, index) => ({ ...step, id: index + 1 })) ?? [
        {
          id: 1,
          name:
            kind === "review"
              ? t("approvals.form.reviewStep")
              : t("approvals.form.defaultStep", { count: 1 }),
          approvers: { kind: "users", refs: [] },
          rule: "any",
        },
      ],
  );
  const [reviewFields, setReviewFields] = useState<string[]>(process?.reviewFields ?? []);
  const [onApprove, setOnApprove] = useState(() => updateDrafts(process?.onApprove));
  const [onReject, setOnReject] = useState(() => updateDrafts(process?.onReject));
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const [changed] = useChanged([
    name,
    module,
    trigger,
    active,
    filtered,
    draft,
    steps,
    reviewFields,
    onApprove,
    onReject,
  ]);
  const unsaved = useUnsavedChanges(changed);
  const metadata = useModule(module);
  const fields = metadata.data?.fields ?? [];
  const reviewable = fields.filter(
    (field) =>
      reviewFields.includes(field.apiName) ||
      (field.views.view && field.views.edit && !field.acceptsJsonArray),
  );

  function changeModule(next: string) {
    setModule(next);
    // Conditions, reviewed fields and updates name fields of the previous module.
    setDraft(filtered ? { join: "and", rows: [newRow(EMPTY_CRITERIA)] } : EMPTY_CRITERIA);
    setReviewFields([]);
    setOnApprove([]);
    setOnReject([]);
  }
  function chooseFiltered(next: boolean) {
    setFiltered(next);
    if (next && draft?.rows.length === 0) setDraft({ ...draft, rows: [newRow(draft)] });
  }
  const updateStep = (id: number, patch: Partial<StepDraft>) =>
    setSteps((current) => current.map((step) => (step.id === id ? { ...step, ...patch } : step)));

  function problems(): string[] {
    const found: string[] = [];
    if (!name.trim()) found.push(t("approvals.form.errors.name"));
    if (filtered && draft && (draft.rows.length === 0 || !isDraftComplete(draft, fields)))
      found.push(t("approvals.form.errors.criteria"));
    for (const [index, step] of steps.entries()) {
      if (!step.name.trim()) found.push(t("approvals.form.errors.stepName", { count: index + 1 }));
      if (step.approvers.kind !== "record_owner_manager" && step.approvers.refs.length === 0)
        found.push(t("approvals.form.errors.approvers", { count: index + 1 }));
    }
    if (kind === "review" && reviewFields.length === 0)
      found.push(t("approvals.form.errors.reviewFields"));
    if ([...onApprove, ...onReject].some((update) => !update.field || update.value === null))
      found.push(t("approvals.form.errors.updates"));
    return found;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = problems();
    setErrors(found);
    if (found.length) return;
    const criteria = draft ? criteriaFromDraft(draft) : stored;
    setBusy(true);
    try {
      await saveProcess(orgSlug, kind, process?.id, {
        name: name.trim(),
        module,
        trigger,
        criteria: filtered && criteria ? { kind: "criteria", criteria } : { kind: "all_records" },
        steps: steps.map(({ id: _id, ...step }) => step),
        ...(kind === "review" ? { reviewFields } : {}),
        onApprove: updateActions(onApprove),
        onReject: updateActions(onReject),
        active,
      });
      await unsaved.settle();
      router.push(processListPath(orgSlug, kind));
    } catch (error) {
      setErrors([errorText(error, t("approvals.saveError"))]);
      setBusy(false);
    }
  }

  const labelClass = "mb-1 block text-sm font-semibold text-text";
  const wideControl = `${controlClass} w-full`;
  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex max-w-4xl flex-col gap-6"
      data-testid={`${kind}-process-form`}
    >
      {unsaved.dialog}
      <div className="flex items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-xl font-bold text-text">
            {process
              ? t(`approvals.setup.${kind}.edit`, { name: process.name })
              : t(`approvals.setup.${kind}.new`)}
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            {t(`approvals.setup.${kind}.formSubtitle`)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={processListPath(orgSlug, kind)}
            className="rounded-md border border-border px-3.5 py-2 text-sm font-semibold text-text transition-colors hover:bg-surface-secondary"
          >
            {t("approvals.cancel")}
          </Link>
          <Button variant="primary" type="submit" isDisabled={busy || !metadata.data}>
            {busy ? t("approvals.saving") : t("approvals.save")}
          </Button>
        </div>
      </div>

      {(errors.length > 0 || metadata.isError) && (
        <ErrorBox>
          <ul className="space-y-1">
            {(errors.length ? errors : [t("approvals.loadError")]).map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </ErrorBox>
      )}

      <Card title={t("approvals.form.basics")}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label>
            <span className={labelClass}>{t("approvals.form.name")}</span>
            <input
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={wideControl}
            />
          </label>
          <label>
            <span className={labelClass}>{t("approvals.form.module")}</span>
            <select
              value={module}
              onChange={(event) => changeModule(event.target.value)}
              className={wideControl}
            >
              {[...new Set<string>([...modules, module])].map((id) => (
                <option key={id} value={id}>
                  {display.getModulePlural(id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelClass}>{t("approvals.form.trigger")}</span>
            <select
              value={trigger}
              onChange={(event) => setTrigger(event.target.value as ProcessTrigger)}
              className={wideControl}
            >
              <option value="create_or_edit">{t("approvals.form.onCreateOrEdit")}</option>
              <option value="create">{t("approvals.form.onCreate")}</option>
              <option value="edit">{t("approvals.form.onEdit")}</option>
            </select>
          </label>
          <div className="flex items-end pb-2">
            <Switch
              label={t("approvals.form.activeLabel")}
              isSelected={active}
              onChange={setActive}
            />
          </div>
        </div>
      </Card>

      <Card title={t("approvals.form.criteria")}>
        <div className="flex flex-wrap items-center gap-6">
          {[false, true].map((value) => (
            <label key={String(value)} className="flex items-center gap-2 text-md text-text">
              <input
                type="radio"
                name="process-criteria"
                checked={filtered === value}
                onChange={() => chooseFiltered(value)}
              />
              {t(value ? "approvals.form.someRecords" : "approvals.form.allRecords")}
            </label>
          ))}
        </div>
        {filtered &&
          (draft ? (
            <CriteriaEditor
              module={module}
              fields={fields}
              users={options.users}
              draft={draft}
              onChange={setDraft}
            />
          ) : (
            <div className="space-y-3">
              <p>{t("approvals.form.complexCriteria")}</p>
              <Button
                variant="secondary"
                size="compact"
                onPress={() => setDraft({ join: "and", rows: [newRow(EMPTY_CRITERIA)] })}
              >
                {t("criteria.add")}
              </Button>
            </div>
          ))}
      </Card>

      {kind === "review" && (
        <Card title={t("approvals.form.reviewFields")}>
          <div className="grid max-h-64 grid-cols-1 gap-1 overflow-y-auto md:grid-cols-3">
            {reviewable.map((field) => (
              <label key={field.apiName} className="flex items-center gap-2 text-md text-text">
                <input
                  type="checkbox"
                  checked={reviewFields.includes(field.apiName)}
                  onChange={(event) =>
                    setReviewFields((current) =>
                      event.target.checked
                        ? [...current, field.apiName]
                        : current.filter((other) => other !== field.apiName),
                    )
                  }
                />
                {display.getFieldLabel(module, field)}
              </label>
            ))}
          </div>
        </Card>
      )}

      <Card title={t(kind === "review" ? "approvals.form.reviewer" : "approvals.form.steps")}>
        {steps.map((step, index) => {
          const count = index + 1;
          return (
            <fieldset
              key={step.id}
              aria-label={t("approvals.form.step", { count })}
              className="space-y-3 rounded-md border border-border bg-surface-secondary/20 p-4"
            >
              {kind === "approval" && (
                <div className="flex items-center justify-between">
                  <span className="text-md font-semibold text-primary">
                    {t("approvals.form.step", { count })}
                  </span>
                  {steps.length > 1 && (
                    <Button
                      variant="ghost"
                      size="compact"
                      onPress={() =>
                        setSteps((current) => current.filter((other) => other.id !== step.id))
                      }
                    >
                      {t("approvals.form.removeStep", { count })}
                    </Button>
                  )}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <label>
                  <span className={labelClass}>{t("approvals.form.stepName", { count })}</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={step.name}
                    onChange={(event) => updateStep(step.id, { name: event.target.value })}
                    className={wideControl}
                  />
                </label>
                <label>
                  <span className={labelClass}>{t("approvals.form.approverKind", { count })}</span>
                  <select
                    value={step.approvers.kind}
                    onChange={(event) =>
                      updateStep(step.id, {
                        approvers: {
                          kind: event.target.value as ProcessStep["approvers"]["kind"],
                          refs: [],
                        },
                      })
                    }
                    className={wideControl}
                  >
                    <option value="users">{t("approvals.form.users")}</option>
                    <option value="roles">{t("approvals.form.roles")}</option>
                    <option value="groups">{t("approvals.form.groups")}</option>
                    <option value="record_owner_manager">{t("approvals.form.manager")}</option>
                  </select>
                </label>
                <label>
                  <span className={labelClass}>{t("approvals.form.rule", { count })}</span>
                  <select
                    value={step.rule}
                    onChange={(event) =>
                      updateStep(step.id, { rule: event.target.value as ProcessStep["rule"] })
                    }
                    className={wideControl}
                  >
                    <option value="any">{t("approvals.form.ruleAny")}</option>
                    <option value="all">{t("approvals.form.ruleAll")}</option>
                  </select>
                </label>
              </div>
              {step.approvers.kind === "record_owner_manager" ? (
                <p className="text-sm text-text-muted">{t("approvals.form.managerHint")}</p>
              ) : (
                <ApproverPicker
                  key={step.approvers.kind}
                  kind={step.approvers.kind}
                  refs={step.approvers.refs}
                  step={count}
                  options={options}
                  onChange={(refs) =>
                    updateStep(step.id, { approvers: { ...step.approvers, refs } })
                  }
                />
              )}
            </fieldset>
          );
        })}
        {kind === "approval" && steps.length < MAX_STEPS && (
          <Button
            variant="secondary"
            size="compact"
            onPress={() =>
              setSteps((current) => [
                ...current,
                {
                  id: Math.max(...current.map((step) => step.id)) + 1,
                  name: t("approvals.form.defaultStep", { count: current.length + 1 }),
                  approvers: { kind: "users", refs: [] },
                  rule: "any",
                },
              ])
            }
          >
            {t("approvals.form.addStep")}
          </Button>
        )}
      </Card>

      <Card title={t("approvals.actions")}>
        <FieldUpdatesEditor
          title={t("approvals.form.onApprove")}
          module={module}
          fields={fields}
          users={options.users}
          updates={onApprove}
          onChange={setOnApprove}
        />
        <FieldUpdatesEditor
          title={t("approvals.form.onReject")}
          module={module}
          fields={fields}
          users={options.users}
          updates={onReject}
          onChange={setOnReject}
        />
      </Card>
    </form>
  );
}
