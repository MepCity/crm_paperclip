import {
  type ApprovalRule,
  isExplicitApprover,
  MAX_APPROVAL_STAGES,
} from "@crm/core/approvals/types";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ActionList } from "@/modules/automation-rules/action-editor";
import type { ActionDraft } from "@/modules/automation-rules/draft";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { ApproverPicker } from "./approver-picker";
import type { ApproverOptions, ProcessKind, ProcessStep } from "./types";

export type StepDraft = Omit<ProcessStep, "onApprove"> & { id: number; actions: ActionDraft[] };

export function ProcessStages({
  kind,
  steps,
  options,
  choices,
  flow,
  newStep,
  onChange,
  onFlow,
}: {
  kind: ProcessKind;
  steps: StepDraft[];
  options: ApproverOptions;
  choices: EditorChoices;
  flow: ApprovalRule["flow"];
  newStep: (count: number) => StepDraft;
  onChange: (steps: StepDraft[]) => void;
  onFlow: (flow: ApprovalRule["flow"]) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { fields, module } = choices;
  const labelClass = "mb-1 block text-sm font-semibold text-text";
  const wideControl = `${controlClass} w-full`;
  const updateStep = (id: number, patch: Partial<StepDraft>) =>
    onChange(steps.map((step) => (step.id === id ? { ...step, ...patch } : step)));
  return (
    <>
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
                    onPress={() => onChange(steps.filter((other) => other.id !== step.id))}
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
                        ...(event.target.value === "hierarchy" ? { levels: 1 } : {}),
                      },
                      rule: isExplicitApprover(event.target.value)
                        ? step.rule
                        : event.target.value === "hierarchy"
                          ? "all"
                          : "any",
                    })
                  }
                  className={wideControl}
                >
                  <option value="users">{t("approvals.form.users")}</option>
                  <option value="roles">{t("approvals.form.roles")}</option>
                  <option value="groups">{t("approvals.form.groups")}</option>
                  <option value="record_owner_manager">{t("approvals.form.manager")}</option>
                  {kind === "approval" && (
                    <>
                      <option value="record_owner">{t("approvals.rules.recordOwner")}</option>
                      <option value="hierarchy">{t("approvals.rules.hierarchy")}</option>
                      <option value="user_field">{t("approvals.rules.userField")}</option>
                    </>
                  )}
                </select>
              </label>
              {(kind === "review" ||
                isExplicitApprover(step.approvers.kind) ||
                step.approvers.kind === "record_owner_manager") && (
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
              )}
            </div>
            {step.approvers.kind === "record_owner_manager" ? (
              <p className="text-sm text-text-muted">{t("approvals.form.managerHint")}</p>
            ) : isExplicitApprover(step.approvers.kind) ? (
              <ApproverPicker
                key={step.approvers.kind}
                kind={step.approvers.kind}
                refs={step.approvers.refs}
                step={count}
                options={options}
                onChange={(refs) => updateStep(step.id, { approvers: { ...step.approvers, refs } })}
              />
            ) : step.approvers.kind === "hierarchy" ? (
              <label>
                <span className={labelClass}>{t("approvals.rules.levels")}</span>
                <input
                  className={controlClass}
                  type="number"
                  min={1}
                  max={10}
                  value={step.approvers.levels ?? 1}
                  onChange={(event) =>
                    updateStep(step.id, {
                      approvers: {
                        ...step.approvers,
                        levels: Math.max(1, Math.min(10, Number(event.target.value))),
                      },
                    })
                  }
                />
              </label>
            ) : step.approvers.kind === "user_field" ? (
              <label>
                <span className={labelClass}>{t("approvals.rules.userField")}</span>
                <select
                  className={controlClass}
                  value={step.approvers.field ?? ""}
                  onChange={(event) =>
                    updateStep(step.id, {
                      approvers: { ...step.approvers, field: event.target.value },
                    })
                  }
                >
                  <option value="">{t("criteria.selectField")}</option>
                  {fields
                    .filter(
                      ({ dataType, acceptsJsonArray, views }) =>
                        dataType === "ownerlookup" && !acceptsJsonArray && views.view,
                    )
                    .map((field) => (
                      <option value={field.apiName} key={field.apiName}>
                        {display.getFieldLabel(module, field)}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
            {kind === "approval" && (
              <ActionList
                label={t("approvals.form.onApprove")}
                actions={step.actions}
                choices={choices}
                deleting={false}
                only={["field_update"]}
                limit={20}
                onChange={(actions) => updateStep(step.id, { actions })}
              />
            )}
          </fieldset>
        );
      })}
      {kind === "approval" && steps.length < MAX_APPROVAL_STAGES && (
        <Button
          variant="secondary"
          size="compact"
          onPress={() =>
            onChange([
              ...steps,
              {
                ...newStep(steps.length + 1),
                id: Math.max(...steps.map(({ id }) => id)) + 1,
              },
            ])
          }
        >
          {t("approvals.form.addStep")}
        </Button>
      )}
      {kind === "approval" && steps.length > 1 && (
        <div className="grid gap-3 md:grid-cols-2">
          <label>
            <span className={labelClass}>{t("approvals.rules.flow")}</span>
            <select
              className={wideControl}
              value={flow === "any" ? "any" : "all"}
              onChange={(event) => onFlow(event.target.value === "any" ? "any" : "sequential")}
            >
              <option value="any">{t("approvals.rules.any")}</option>
              <option value="all">{t("approvals.rules.all")}</option>
            </select>
          </label>
          {flow !== "any" && (
            <label>
              <span className={labelClass}>{t("approvals.rules.stageOrder")}</span>
              <select
                className={wideControl}
                value={flow}
                onChange={(event) =>
                  onFlow(event.target.value === "parallel" ? "parallel" : "sequential")
                }
              >
                <option value="parallel">{t("approvals.rules.parallel")}</option>
                <option value="sequential">{t("approvals.rules.sequential")}</option>
              </select>
            </label>
          )}
        </div>
      )}
    </>
  );
}
