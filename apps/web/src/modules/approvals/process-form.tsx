"use client";

import {
  type ApprovalRule,
  FINAL_ACTION_KINDS,
  isExplicitApprover,
  MAX_APPROVAL_RULES,
} from "@crm/core/approvals/types";
import { actionItemSchema } from "@crm/core/automation/model";
import type { Criteria } from "@crm/core/records";
import { useQuery } from "@tanstack/react-query";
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
import { ActionList } from "@/modules/automation-rules/action-editor";
import { type ActionDraft, actionDrafts, newKey } from "@/modules/automation-rules/draft";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { fetchApproverOptions, fetchProcess, saveProcess } from "./api";
import { errorText } from "./error-text";
import { FieldUpdatesEditor, type UpdateDraft } from "./field-updates-editor";
import { PROCESS_MODULES } from "./modules";
import { ProcessRuleSettings } from "./process-rule-settings";
import { ProcessStages, type StepDraft } from "./process-stages";
import type {
  ApprovalProcess,
  ApproverOptions,
  FieldUpdateAction,
  ProcessKind,
  ProcessTrigger,
} from "./types";

type RuleDraft = {
  id: string;
  filtered: boolean;
  criteria: Criteria | null;
  draft: CriteriaDraft | null;
  steps: StepDraft[];
  flow: ApprovalRule["flow"];
  approverEdit: ApprovalRule["approverEdit"];
  editRejected: boolean;
  rejectionScope: ApprovalRule["rejectionScope"];
  onApprove: ActionDraft[];
  onReject: ActionDraft[];
};

const actionsOf = (drafts: readonly ActionDraft[]) => drafts.map(({ action }) => action);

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
  const [description, setDescription] = useState(process?.description ?? "");
  const { timeZone } = useFormat();
  const newStep = (count: number): StepDraft => ({
    id: count,
    name:
      kind === "review"
        ? t("approvals.form.reviewStep")
        : t("approvals.form.defaultStep", { count }),
    approvers: { kind: "users", refs: [] },
    rule: "any",
    actions: [],
  });
  const toDraft = (rule?: Partial<ApprovalRule>): RuleDraft => {
    const criteria = rule?.criteria?.kind === "criteria" ? rule.criteria.criteria : null;
    return {
      id: rule?.id ?? newKey(),
      filtered: criteria !== null,
      criteria,
      draft: draftFromCriteria(criteria, timeZone),
      steps: rule?.steps?.map(({ onApprove, ...step }, index) => ({
        ...step,
        id: index + 1,
        actions: actionDrafts(onApprove ?? []),
      })) ?? [newStep(1)],
      flow: rule?.flow ?? "sequential",
      approverEdit: rule?.approverEdit ?? { kind: process && kind === "approval" ? "all" : "off" },
      editRejected: rule?.editRejected ?? true,
      rejectionScope: rule?.rejectionScope ?? "all",
      onApprove: actionDrafts(rule?.onApprove ?? []),
      onReject: actionDrafts(rule?.onReject ?? []),
    };
  };
  const [rules, setRules] = useState<RuleDraft[]>(
    () =>
      process?.rules?.map(toDraft) ?? [
        toDraft(
          process
            ? {
                criteria: process.criteria,
                steps: process.steps,
                onApprove: process.onApprove,
                onReject: process.onReject,
              }
            : undefined,
        ),
      ],
  );
  const [selected, setSelected] = useState(() => rules[0]?.id ?? "");
  const [ordering, setOrdering] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const rule = rules.find(({ id }) => id === selected) ?? rules[0] ?? toDraft();
  const { filtered, draft, steps } = rule;
  const patchRule = (patch: Partial<RuleDraft>) =>
    setRules((current) =>
      current.map((other) => (other.id === rule.id ? { ...other, ...patch } : other)),
    );
  const setDraft = (draft: CriteriaDraft | null) => patchRule({ draft });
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
    description,
    rules,
    order.length && order.some((id, index) => id !== rules[index]?.id),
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

  const taskFields = useModule(kind === "approval" ? "Tasks" : module);
  const actionChoices = useQuery({
    queryKey: ["approvals", "action-options", orgSlug, module],
    queryFn: () => fetchApproverOptions(orgSlug, module),
    enabled: kind === "approval",
  });
  const choices: EditorChoices = {
    module: module as EditorChoices["module"],
    fields,
    users: options.users,
    roles: options.roles,
    groups: options.groups,
    emailTemplates: [],
    assignmentRules: [],
    taskFields: taskFields.data?.fields ?? [],
    ...actionChoices.data,
  };

  function changeModule(next: string) {
    setModule(next);
    setRules((current) =>
      current.map((draft) => ({
        ...draft,
        criteria: null,
        draft: draft.filtered ? { join: "and", rows: [newRow(EMPTY_CRITERIA)] } : EMPTY_CRITERIA,
        approverEdit: draft.approverEdit.kind === "fields" ? { kind: "off" } : draft.approverEdit,
        steps: draft.steps.map((step) => ({
          ...step,
          approvers:
            step.approvers.kind === "user_field"
              ? { kind: "user_field", refs: [] }
              : step.approvers,
          actions: [],
        })),
        onApprove: [],
        onReject: [],
      })),
    );
    setReviewFields([]);
    setOnApprove([]);
    setOnReject([]);
  }
  function chooseFiltered(next: boolean) {
    patchRule({
      filtered: next,
      ...(next && draft?.rows.length === 0 ? { draft: { ...draft, rows: [newRow(draft)] } } : {}),
    });
  }
  function problems(): string[] {
    const found: string[] = [];
    if (!name.trim()) found.push(t("approvals.form.errors.name"));
    for (const [index, rule] of rules.entries()) {
      const errors: string[] = [];
      if (
        rule.filtered &&
        rule.draft &&
        (rule.draft.rows.length === 0 || !isDraftComplete(rule.draft, fields))
      )
        errors.push(t("approvals.form.errors.criteria"));
      for (const [index, step] of rule.steps.entries()) {
        if (!step.name.trim())
          errors.push(t("approvals.form.errors.stepName", { count: index + 1 }));
        if (
          (isExplicitApprover(step.approvers.kind) && !step.approvers.refs.length) ||
          (step.approvers.kind === "user_field" && !step.approvers.field)
        )
          errors.push(t("approvals.form.errors.approvers", { count: index + 1 }));
      }
      if (rule.approverEdit.kind === "fields" && !rule.approverEdit.fields.length)
        errors.push(t("approvals.rules.chooseEditFields"));
      if (
        [...rule.onApprove, ...rule.onReject, ...rule.steps.flatMap(({ actions }) => actions)].some(
          ({ action }) => !actionItemSchema.safeParse(action).success,
        )
      )
        errors.push(t("approvals.rules.invalidAction"));
      found.push(
        ...errors.map((error) =>
          rules.length === 1
            ? error
            : `${t("approvals.rules.number", { count: index + 1 })} — ${error}`,
        ),
      );
    }
    if (kind === "review" && reviewFields.length === 0)
      found.push(t("approvals.form.errors.reviewFields"));
    if (
      kind === "review" &&
      [...onApprove, ...onReject].some((update) => !update.field || update.value === null)
    )
      found.push(t("approvals.form.errors.updates"));
    return found;
  }

  function ruleInput(rule: RuleDraft) {
    const criteria = rule.draft ? criteriaFromDraft(rule.draft) : rule.criteria;
    return {
      id: rule.id,
      criteria:
        rule.filtered && criteria
          ? { kind: "criteria" as const, criteria }
          : { kind: "all_records" as const },
      steps: rule.steps.map(({ id: _id, actions, ...step }) => ({
        ...step,
        ...(actions.length ? { onApprove: actionsOf(actions) } : {}),
      })),
      flow: rule.steps.length < 2 ? ("sequential" as const) : rule.flow,
      approverEdit: rule.approverEdit,
      editRejected: rule.editRejected,
      rejectionScope: rule.rejectionScope,
      onApprove: actionsOf(rule.onApprove),
      onReject: actionsOf(rule.onReject),
    };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const found = problems();
    setErrors(found);
    if (found.length) return;
    const arranged = ordering
      ? order.flatMap((id) => rules.filter((rule) => rule.id === id))
      : rules;
    const input = ruleInput(rule);
    setBusy(true);
    try {
      await saveProcess(orgSlug, kind, process?.id, {
        name: name.trim(),
        module,
        trigger,
        ...(kind === "approval"
          ? { description: description.trim(), rules: arranged.map(ruleInput) }
          : {
              criteria: input.criteria,
              steps: input.steps,
              reviewFields,
              onApprove: updateActions(onApprove),
              onReject: updateActions(onReject),
            }),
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
            {busy
              ? t("approvals.saving")
              : ordering
                ? t("approvals.rules.saveOrder")
                : t("approvals.save")}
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
        {kind === "approval" && (
          <label className="block">
            <span className={labelClass}>{t("approvals.form.description")}</span>
            <textarea
              className={wideControl}
              rows={2}
              maxLength={2000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
        )}
      </Card>

      {kind === "approval" && (
        <Card title={t("approvals.columns.rules")}>
          {ordering ? (
            <ol className="space-y-2">
              {order.map((id, index) => (
                <li key={id} className="flex items-center gap-2">
                  <span>
                    {t("approvals.rules.number", {
                      count: rules.findIndex((rule) => rule.id === id) + 1,
                    })}
                  </span>
                  {([-1, 1] as const).map((direction) => (
                    <Button
                      key={direction}
                      variant="ghost"
                      size="compact"
                      isDisabled={index + direction < 0 || index + direction >= order.length}
                      onPress={() =>
                        setOrder((current) => {
                          const next = [...current];
                          next.splice(index, 1);
                          next.splice(index + direction, 0, id);
                          return next;
                        })
                      }
                    >
                      {t(direction < 0 ? "approvals.rules.up" : "approvals.rules.down", {
                        count: index + 1,
                      })}
                    </Button>
                  ))}
                </li>
              ))}
            </ol>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {rules.map(({ id }, index) => (
                <Button
                  key={id}
                  variant={id === rule.id ? "primary" : "secondary"}
                  size="compact"
                  onPress={() => setSelected(id)}
                >
                  {t("approvals.rules.number", { count: index + 1 })}
                </Button>
              ))}
              {rules.length < MAX_APPROVAL_RULES && (
                <Button
                  variant="secondary"
                  size="compact"
                  onPress={() => {
                    const next = toDraft({ approverEdit: { kind: "off" } });
                    setRules((current) => [...current, next]);
                    setSelected(next.id);
                  }}
                >
                  {t("approvals.rules.add")}
                </Button>
              )}
            </div>
          )}
          {rules.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {ordering ? (
                <Button
                  variant="secondary"
                  size="compact"
                  onPress={() => {
                    setOrdering(false);
                    setOrder([]);
                  }}
                >
                  {t("approvals.cancel")}
                </Button>
              ) : (
                <>
                  <Button
                    variant="secondary"
                    size="compact"
                    onPress={() => {
                      setOrdering(true);
                      setOrder(rules.map(({ id }) => id));
                    }}
                  >
                    {t("approvals.rules.reorder")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="compact"
                    onPress={() => {
                      const kept = rules.filter(({ id }) => id !== rule.id);
                      setRules(kept);
                      setSelected(kept[0]?.id ?? "");
                    }}
                  >
                    {t("approvals.rules.remove")}
                  </Button>
                </>
              )}
            </div>
          )}
        </Card>
      )}

      {!ordering && (
        <div className="flex flex-col gap-6" key={rule.id}>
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
            <ProcessStages
              kind={kind}
              steps={steps}
              options={options}
              choices={choices}
              flow={rule.flow}
              newStep={newStep}
              onChange={(steps) => patchRule({ steps })}
              onFlow={(flow) => patchRule({ flow })}
            />
          </Card>

          {kind === "approval" && (
            <Card title={t("approvals.rules.settings")}>
              <ProcessRuleSettings
                rule={rule}
                module={module}
                fields={fields}
                patchRule={patchRule}
              />
            </Card>
          )}

          <Card title={t("approvals.actions")}>
            {kind === "approval" ? (
              <div className="space-y-4">
                {actionChoices.isError && <ErrorBox>{t("approvals.loadError")}</ErrorBox>}
                <ActionList
                  label={t("approvals.form.onApprove")}
                  actions={rule.onApprove}
                  choices={choices}
                  deleting={false}
                  only={FINAL_ACTION_KINDS}
                  limit={20}
                  single={["webhook", "function"]}
                  onChange={(onApprove) => patchRule({ onApprove })}
                />
                <ActionList
                  label={t("approvals.form.onReject")}
                  actions={rule.onReject}
                  choices={choices}
                  deleting={false}
                  only={FINAL_ACTION_KINDS}
                  limit={20}
                  single={["webhook", "function"]}
                  onChange={(onReject) => patchRule({ onReject })}
                />
              </div>
            ) : (
              <>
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
              </>
            )}
          </Card>
        </div>
      )}
    </form>
  );
}
