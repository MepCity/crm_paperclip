"use client";

import type { PlanChoices } from "@crm/core/incentives";
import {
  type EVENT_WHEN,
  ITEM_AMOUNTS,
  ITEM_FIELDS,
  isEarnerField,
  type PartnerScope,
  type PlanInput,
  partnerPaths,
  QUOTA_PERIODS,
} from "@crm/core/incentives/model";
import type { Criteria, FieldDefinition } from "@crm/core/records";
import { useState } from "react";
import {
  criteriaFromDraft,
  draftFromCriteria,
  EMPTY_CRITERIA,
  isDraftComplete,
} from "@/components/records/criteria/criteria-draft";
import { CriteriaEditor } from "@/components/records/criteria/criteria-editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Icons } from "@/components/ui/icon";
import { MultiSelect } from "@/components/ui/multi-select";
import { RadioGroup } from "@/components/ui/radio-group";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { accessName } from "@/i18n/access-names";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import { PeoplePicker } from "@/modules/automation-rules/people-picker";
import { useWords } from "./audience";
import { NumberBox } from "./number-box";
import { eventOf, withKind } from "./plan-draft";
import { StructureEditor } from "./structure-editor";
import { usePathName } from "./use-path-name";

export interface StepProps {
  plan: PlanInput;
  choices: PlanChoices;
  onChange: (plan: PlanInput) => void;
}

/** Conditions that are being written; the plan gets them once every row is complete. */
function Conditions({
  label,
  module,
  fields,
  users,
  value,
  onChange,
}: {
  label: string;
  module: string;
  fields: readonly FieldDefinition[];
  users: PlanChoices["users"];
  value: Criteria | null;
  onChange: (criteria: Criteria | null) => void;
}) {
  const t = useWords();
  const { timeZone } = useFormat();
  const [draft, setDraft] = useState(() =>
    value ? draftFromCriteria(value, timeZone) : EMPTY_CRITERIA,
  );
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 text-sm text-text-muted">{label}</legend>
      {draft ? (
        <CriteriaEditor
          module={module}
          fields={fields}
          users={users}
          draft={draft}
          onChange={(next) => {
            setDraft(next);
            onChange(
              next.rows.length > 0 && isDraftComplete(next, fields)
                ? criteriaFromDraft(next)
                : null,
            );
          }}
        />
      ) : (
        <>
          <p>{t("modules.definitionWrites.complexFilter")}</p>
          <Button
            variant="secondary"
            size="compact"
            onPress={() => {
              setDraft(EMPTY_CRITERIA);
              onChange(null);
            }}
          >
            {t("incentives.wizard.replaceCriteria")}
          </Button>
        </>
      )}
    </fieldset>
  );
}

export function DetailsStep({ plan, choices, onChange, fixed }: StepProps & { fixed: boolean }) {
  const t = useWords();
  return (
    <div className="space-y-4">
      <TextField
        label={t("incentives.wizard.name")}
        isRequired
        maxLength={100}
        value={plan.name}
        onChange={(name) => onChange({ ...plan, name })}
      />
      <TextField
        label={t("incentives.wizard.code")}
        description={t("incentives.wizard.codeHelp")}
        isRequired
        isDisabled={fixed}
        maxLength={30}
        value={plan.code}
        onChange={(code) => onChange({ ...plan, code })}
      />
      <TextArea
        label={t("incentives.wizard.description")}
        maxLength={1000}
        rows={3}
        value={plan.description}
        onChange={(description) => onChange({ ...plan, description })}
      />
      <RadioGroup
        label={t("incentives.wizard.type")}
        isDisabled={fixed}
        value={plan.type}
        onChange={(type) =>
          onChange(withKind(plan, { type: type as PlanInput["type"], basis: plan.basis }, choices))
        }
        options={[
          { value: "transaction", label: t("incentives.wizard.typeTransaction") },
          { value: "quota", label: t("incentives.wizard.typeQuota") },
        ]}
      />
      <RadioGroup
        label={t("incentives.wizard.basis")}
        isDisabled={fixed}
        value={plan.basis}
        onChange={(basis) =>
          onChange(withKind(plan, { type: plan.type, basis: basis as PlanInput["basis"] }, choices))
        }
        options={[
          { value: "total", label: t("incentives.wizard.basisTotal") },
          {
            value: "items",
            label: t("incentives.wizard.basisItems"),
            isDisabled: !choices.modules.some(({ module }) => ITEM_FIELDS[module]),
          },
        ]}
      />
    </div>
  );
}

const fieldsOf = ({ choices, plan }: Pick<StepProps, "choices" | "plan">) =>
  choices.modules.find(({ module }) => module === plan.event.module)?.fields ?? [];

export function EventStep({ plan, choices, onChange }: StepProps) {
  const t = useWords();
  const display = useMetadataDisplayAdapter();
  const { event } = plan;
  const fields = fieldsOf({ plan, choices });
  const update = (changes: Partial<PlanInput["event"]>) =>
    onChange({ ...plan, event: { ...event, ...changes } });
  const options = (test: (field: FieldDefinition) => boolean) =>
    fields
      .filter(test)
      .map((field) => ({
        id: field.apiName,
        label: display.adaptField(event.module, field).label,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, "tr"));
  const none = { id: "", label: t("incentives.wizard.choose") };
  const pathName = usePathName(choices);
  const earners = plan.partners
    ? partnerPaths(fields).map((id) => ({ id, label: pathName(event.module, id) }))
    : options(isEarnerField);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-4">
        <Choice
          label={t("incentives.wizard.module")}
          value={event.module}
          options={choices.modules
            .filter(({ module }) => plan.basis === "total" || ITEM_FIELDS[module])
            .map(({ module }) => ({ id: module, label: display.getModulePlural(module) }))}
          onChange={(module) => onChange({ ...plan, event: eventOf(choices, module, plan.basis) })}
        />
        <Choice
          label={t("incentives.wizard.recipientField")}
          value={event.recipientField}
          options={[none, ...earners]}
          onChange={(recipientField) => update({ recipientField })}
        />
        {plan.basis === "total" ? (
          <Choice
            label={t("incentives.wizard.amountField")}
            value={event.amountField ?? ""}
            options={[none, ...options(({ dataType }) => dataType === "currency")]}
            onChange={(name) => update({ amountField: name || null })}
          />
        ) : (
          <Choice
            label={t("incentives.wizard.itemAmount")}
            value={event.itemAmount}
            options={ITEM_AMOUNTS.map((id) => ({
              id,
              label: t(`incentives.wizard.itemAmounts.${id}`),
            }))}
            onChange={(itemAmount) => update({ itemAmount })}
          />
        )}
        <Choice
          label={t("incentives.wizard.dateField")}
          value={event.dateField ?? ""}
          options={[
            { id: "", label: t("incentives.wizard.dateMoment") },
            ...options(({ dataType }) => dataType === "date" || dataType === "datetime"),
          ]}
          onChange={(name) => update({ dateField: name || null })}
        />
      </div>
      <RadioGroup
        label={t("incentives.wizard.when")}
        value={event.when}
        onChange={(when) => update({ when: when as (typeof EVENT_WHEN)[number] })}
        options={[
          { value: "both", label: t("incentives.wizard.whenBoth") },
          { value: "create", label: t("incentives.wizard.whenCreate") },
          { value: "edit", label: t("incentives.wizard.whenEdit") },
        ]}
      />
      <Conditions
        key={event.module}
        label={t("incentives.wizard.criteria")}
        module={event.module}
        fields={fields}
        users={choices.users}
        value={event.criteria}
        onChange={(criteria) => update({ criteria })}
      />
    </div>
  );
}

export function AdjustmentStep({ plan, choices, onChange }: StepProps) {
  const t = useWords();
  const { adjustment } = plan;
  const { clawback } = adjustment;
  const update = (changes: Partial<PlanInput["adjustment"]>) =>
    onChange({ ...plan, adjustment: { ...adjustment, ...changes } });
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <NumberBox
          label={t("incentives.wizard.days")}
          whole
          value={adjustment.days}
          onChange={(days) => update({ days: days ?? 0 })}
        />
        <p className="text-sm text-text-muted">{t("incentives.wizard.daysHelp")}</p>
      </div>
      <RadioGroup
        label={t("incentives.wizard.windowFrom")}
        value={adjustment.from}
        onChange={(from) => update({ from: from as "event" | "approval" })}
        options={[
          { value: "event", label: t("incentives.wizard.windowEvent") },
          { value: "approval", label: t("incentives.wizard.windowApproval") },
        ]}
      />
      <RadioGroup
        label={t("incentives.wizard.clawback")}
        value={clawback.kind}
        onChange={(kind) =>
          update({
            clawback:
              kind === "criteria" ? { kind, criteria: null } : { kind: kind as "unmet" | "none" },
          })
        }
        options={[
          { value: "unmet", label: t("incentives.wizard.clawbackUnmet") },
          { value: "criteria", label: t("incentives.wizard.clawbackCriteria") },
          { value: "none", label: t("incentives.wizard.clawbackNone") },
        ]}
      />
      {clawback.kind === "criteria" && (
        <Conditions
          key={plan.event.module}
          label={t("incentives.wizard.clawbackCriteria")}
          module={plan.event.module}
          fields={fieldsOf({ plan, choices })}
          users={choices.users}
          value={clawback.criteria}
          onChange={(criteria) => update({ clawback: { kind: "criteria", criteria } })}
        />
      )}
      {clawback.kind !== "none" && (
        <Checkbox
          label={t("incentives.wizard.clawbackApproval")}
          isSelected={adjustment.clawbackApproval}
          onChange={(clawbackApproval) => update({ clawbackApproval })}
        />
      )}
    </div>
  );
}

export function StructureStep({ plan, choices, onChange }: StepProps) {
  const t = useWords();
  const { quota } = plan;
  const update = (changes: Partial<NonNullable<PlanInput["quota"]>>) => {
    if (!quota) return;
    const next = { ...quota, ...changes };
    onChange({
      ...plan,
      quota: next,
      // A share of a number of pieces is no amount of money.
      sets:
        next.measure === "quantity"
          ? plan.sets.map((set) => ({ ...set, structure: { ...set.structure, value: "amount" } }))
          : plan.sets,
    });
  };
  return (
    <div className="space-y-5">
      {quota && (
        <>
          <div className="flex flex-wrap gap-4">
            <Choice
              label={t("incentives.wizard.period")}
              value={quota.period}
              options={QUOTA_PERIODS.map((id) => ({
                id,
                label: t(`incentives.wizard.periods.${id}`),
              }))}
              onChange={(period) => update({ period })}
            />
            <Choice
              label={t("incentives.wizard.measure")}
              value={quota.measure}
              options={(["amount", "quantity"] as const).map((id) => ({
                id,
                label: t(`incentives.wizard.measures.${id}`),
              }))}
              onChange={(measure) => update({ measure })}
            />
          </div>
          <RadioGroup
            label={t("incentives.wizard.target")}
            value={quota.target.kind}
            onChange={(kind) =>
              update({
                target: kind === "fixed" ? { kind: "fixed", amount: null } : { kind: "forecast" },
              })
            }
            options={[
              { value: "fixed", label: t("incentives.wizard.targetFixed") },
              // Forecasts have targets of people only.
              ...(plan.partners
                ? []
                : [{ value: "forecast", label: t("incentives.wizard.targetForecast") }]),
            ]}
          />
          {quota.target.kind === "fixed" && (
            <NumberBox
              label={t("incentives.wizard.targetValue")}
              value={quota.target.amount}
              onChange={(amount) => update({ target: { kind: "fixed", amount } })}
            />
          )}
        </>
      )}
      <StructureEditor
        plan={plan}
        products={choices.products}
        currency={choices.currency}
        onChange={(sets) => onChange({ ...plan, sets })}
      />
    </div>
  );
}

/** Which partners earn: those of a program, on all of its tiers or some, or chosen ones. */
function PartnersStep({
  plan,
  scope,
  choices,
  onChange,
  fixed,
}: StepProps & { scope: PartnerScope; fixed: boolean }) {
  const t = useWords();
  const { programs = [], companies = [] } = choices.partners ?? {};
  const change = (partners: PartnerScope) => onChange({ ...plan, partners });
  const tiers =
    scope.kind === "program" ? programs.find(({ id }) => id === scope.programId)?.tiers : [];
  const known = new Set(companies.map(({ id }) => id));
  const gone =
    scope.kind === "companies"
      ? scope.companies
          .filter((id) => !known.has(id))
          .map((id) => ({ id, label: t("incentives.unknown") }))
      : [];
  return (
    <div className="space-y-5">
      <RadioGroup
        label={t("partnerCommissions.scope.label")}
        isDisabled={fixed}
        value={scope.kind}
        onChange={(kind) =>
          change(
            kind === "companies"
              ? { kind, companies: [] }
              : { kind: "program", programId: programs[0]?.id ?? "", tiers: [] },
          )
        }
        options={[
          { value: "program", label: t("partnerCommissions.scope.program") },
          { value: "companies", label: t("partnerCommissions.scope.companies") },
        ]}
      />
      {scope.kind === "companies" ? (
        <MultiSelect
          label={t("partnerCommissions.scope.chosen")}
          placeholder={t("partnerCommissions.scope.choose")}
          options={[...gone, ...companies.map(({ id, name }) => ({ id, label: name }))]}
          showLabel
          value={scope.companies}
          onChange={(ids) => change({ kind: "companies", companies: [...ids] })}
        />
      ) : (
        <>
          <Choice
            label={t("partnerCommissions.scope.programName")}
            value={scope.programId}
            options={[
              { id: "", label: t("incentives.wizard.choose") },
              ...programs.map(({ id, name }) => ({ id, label: name })),
            ]}
            onChange={(programId) => change({ kind: "program", programId, tiers: [] })}
          />
          {tiers && tiers.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm text-text-muted">
                {t("partnerCommissions.scope.tiers")}
              </legend>
              {tiers.map(({ id, name }) => (
                <Checkbox
                  key={id}
                  label={name}
                  isSelected={scope.tiers.includes(id)}
                  onChange={(selected) =>
                    change({
                      ...scope,
                      tiers: selected
                        ? [...scope.tiers, id]
                        : scope.tiers.filter((one) => one !== id),
                    })
                  }
                />
              ))}
              <p className="text-sm text-text-muted">{t("partnerCommissions.scope.tiersHelp")}</p>
            </fieldset>
          )}
        </>
      )}
      <p className="text-sm text-text-muted">
        {t(
          scope.kind === "companies"
            ? "incentives.wizard.recipientsHelp"
            : "partnerCommissions.scope.programHelp",
        )}
      </p>
    </div>
  );
}

export function RecipientsStep({ plan, choices, onChange, fixed }: StepProps & { fixed: boolean }) {
  const t = useWords();
  if (plan.partners)
    return <PartnersStep {...{ plan, choices, onChange, fixed }} scope={plan.partners} />;
  return (
    <div className="space-y-3">
      <PeoplePicker
        label={t("incentives.wizard.recipients")}
        choices={choices}
        value={plan.recipients}
        onChange={(recipients) => onChange({ ...plan, recipients })}
      />
      <p className="text-sm text-text-muted">{t("incentives.wizard.recipientsHelp")}</p>
    </div>
  );
}

export function ApprovalStep({ plan, choices, onChange }: StepProps) {
  const t = useWords();
  const { approval } = plan;
  const { steps } = approval;
  const update = (changes: Partial<PlanInput["approval"]>) =>
    onChange({ ...plan, approval: { ...approval, ...changes } });
  const nameOf = ({ kind, id }: (typeof steps)[number]) => {
    const name = choices[`${kind}s`].find((one) => one.id === id)?.name;
    if (!name) return t("incentives.unknown");
    return kind === "role" ? accessName(name, t) : name;
  };
  return (
    <div className="space-y-5">
      <PeoplePicker
        label={t("incentives.wizard.approvers")}
        choices={choices}
        value={steps.map(({ kind, id }) => ({ kind, id }))}
        onChange={(people) =>
          update({
            steps: people.map(({ kind, id }) => ({
              kind,
              id,
              mode: steps.find((step) => step.kind === kind && step.id === id)?.mode ?? "any",
            })),
          })
        }
      />
      <p className="text-sm text-text-muted">{t("incentives.wizard.selfHelp")}</p>
      {steps.length > 0 && (
        <ol className="space-y-2">
          {steps.map((step, index) => (
            <li key={`${step.kind} ${step.id}`} className="flex items-center gap-3 text-text">
              <span>
                {index + 1}. {nameOf(step)}
              </span>
              {step.kind !== "user" && (
                <Choice
                  hideLabel
                  label={t("incentives.wizard.mode", { name: nameOf(step) })}
                  value={step.mode}
                  options={[
                    { id: "any", label: t("incentives.wizard.anyOf") },
                    { id: "all", label: t("incentives.wizard.allOf") },
                  ]}
                  onChange={(mode) =>
                    update({
                      steps: steps.map((one, at) => (at === index ? { ...one, mode } : one)),
                    })
                  }
                />
              )}
              {index > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("incentives.wizard.moveUp", { name: nameOf(step) })}
                  onPress={() =>
                    update({
                      steps: [
                        ...steps.slice(0, index - 1),
                        step,
                        ...steps.slice(index - 1, index),
                        ...steps.slice(index + 1),
                      ],
                    })
                  }
                >
                  <Icons.chevronUp className="size-4" aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
      {steps.length > 1 && (
        <>
          <RadioGroup
            label={t("incentives.wizard.method")}
            value={approval.method}
            onChange={(method) => update({ method: method as "any" | "all" })}
            options={[
              { value: "all", label: t("incentives.wizard.methodAll") },
              { value: "any", label: t("incentives.wizard.methodAny") },
            ]}
          />
          {approval.method === "all" && (
            <RadioGroup
              label={t("incentives.wizard.order")}
              value={approval.order}
              onChange={(order) => update({ order: order as "sequential" | "parallel" })}
              options={[
                { value: "sequential", label: t("incentives.wizard.sequential") },
                { value: "parallel", label: t("incentives.wizard.parallel") },
              ]}
            />
          )}
        </>
      )}
      {!plan.partners && (
        <Checkbox
          label={t("incentives.wizard.allowSelf")}
          isSelected={approval.allowSelf}
          onChange={(allowSelf) => update({ allowSelf })}
        />
      )}
    </div>
  );
}

export function CalendarStep({ plan, choices, onChange, fixed }: StepProps & { fixed: boolean }) {
  const t = useWords();
  return (
    <div className="flex flex-wrap gap-4">
      <DatePicker
        label={t("incentives.wizard.from")}
        isDisabled={fixed}
        value={plan.from}
        onChange={(from) => from && onChange({ ...plan, from })}
      />
      <DatePicker
        label={t("incentives.wizard.to")}
        minValue={fixed ? choices.today : undefined}
        value={plan.to}
        onChange={(to) => to && onChange({ ...plan, to })}
      />
    </div>
  );
}
