"use client";

import {
  type AutomationRun,
  type RuleTrigger,
  type ScheduledActions,
  type StoredWorkflowRule,
  taskDueDaysSchema,
} from "@crm/core/automation/model";
import { useState } from "react";
import { isDayField } from "@/components/records/criteria/criteria-draft";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ActionList } from "./action-editor";
import { saveWorkflowRule } from "./actions";
import { ConditionEditor } from "./condition-editor";
import { Choice, WholeNumber } from "./controls";
import {
  type BranchDraft,
  branchDraft,
  branchInput,
  emptyBranch,
  newKey,
  type ScheduledDraft,
} from "./draft";
import { ExecutionLog } from "./execution-log";
import { RuleFrame, type RuleHead } from "./rule-frame";
import { TriggerEditor } from "./trigger-editor";
import type { EditorChoices } from "./types";

const cardClass = "space-y-4 rounded-lg border border-border p-5";

function Schedule({
  scheduled,
  count,
  choices,
  onChange,
  onRemove,
}: {
  scheduled: ScheduledDraft;
  count: number;
  choices: EditorChoices;
  onChange: (scheduled: ScheduledDraft) => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const label = t("automation.schedule", { count });
  return (
    <fieldset aria-label={label} className="space-y-4 rounded-md border border-border p-4">
      <div className="flex flex-wrap items-end gap-3">
        <WholeNumber
          min={0}
          label={t("automation.amount")}
          value={scheduled.amount}
          onChange={(amount) => onChange({ ...scheduled, amount: amount as number })}
        />
        <Choice
          label={t("automation.unit")}
          value={scheduled.unit}
          options={(["minutes", "hours", "days", "business_days", "weeks", "months"] as const).map(
            (id) => ({
              id,
              label: t(`automation.units.${id}`),
            }),
          )}
          onChange={(unit) => onChange({ ...scheduled, unit })}
        />
        {scheduled.from !== "trigger" && (
          <Choice
            label={t("automation.when.direction")}
            value={scheduled.direction}
            options={(["after", "before"] as const).map((id) => ({
              id,
              label: t(`automation.${id}`),
            }))}
            onChange={(direction) => onChange({ ...scheduled, direction })}
          />
        )}
        <Choice
          label={t("automation.from")}
          value={scheduled.from}
          options={[
            { id: "trigger", label: t("automation.fromTrigger") },
            ...choices.fields.filter(isDayField).map((field) => ({
              id: field.apiName,
              label: display.getFieldLabel(choices.module, field),
            })),
          ]}
          onChange={(from) =>
            onChange({
              ...scheduled,
              from,
              direction: from === "trigger" ? "after" : scheduled.direction,
            })
          }
        />
        <Button
          variant="ghost"
          aria-label={t("automation.removeSchedule", { count })}
          onPress={onRemove}
        >
          {t("criteria.remove")}
        </Button>
      </div>
      <ActionList
        label={label}
        actions={scheduled.actions}
        choices={choices}
        deleting={false}
        onChange={(actions) => onChange({ ...scheduled, actions })}
      />
    </fieldset>
  );
}

const newSchedule = (): ScheduledDraft => ({
  id: newKey(),
  amount: 1,
  unit: "days" satisfies ScheduledActions["unit"],
  from: "trigger",
  direction: "after",
  actions: [],
});

export function WorkflowEditor({
  orgSlug,
  choices,
  rule,
  start,
  runs = [],
}: {
  orgSlug: string;
  choices: EditorChoices;
  /** Undefined while the rule is being created; then `start` has its name. */
  rule?: StoredWorkflowRule;
  start?: Pick<RuleHead, "name" | "description">;
  runs?: readonly AutomationRun[];
}) {
  const t = useUiTranslations();
  const [head, setHead] = useState<RuleHead>({
    name: rule?.name ?? start?.name ?? "",
    description: rule?.description ?? start?.description ?? "",
    active: rule?.active ?? true,
  });
  const [trigger, setTrigger] = useState<RuleTrigger>(
    rule?.trigger ?? { kind: "record", on: "create", repeat: true },
  );
  const [branches, setBranches] = useState<readonly BranchDraft[]>(
    () => rule?.branches.map(branchDraft) ?? [emptyBranch(true)],
  );
  const deleting = trigger.kind === "record" && trigger.on === "delete";
  const update = (key: string, patch: Partial<BranchDraft>) =>
    setBranches((current) =>
      current.map((branch) => (branch.key === key ? { ...branch, ...patch } : branch)),
    );
  return (
    <RuleFrame
      orgSlug={orgSlug}
      kind="workflow"
      module={choices.module}
      existing={rule && { id: rule.id, revision: rule.revision }}
      head={head}
      onHead={setHead}
      draft={[trigger, branches]}
      onSave={async () => {
        const input = branches.map(branchInput);
        const invalidDueDate = input.some(({ actions, scheduled }) =>
          [...actions, ...scheduled.flatMap((schedule) => schedule.actions)].some(
            (action) =>
              action.kind === "create_task" &&
              !taskDueDaysSchema.safeParse(action.dueInDays).success,
          ),
        );
        if (invalidDueDate)
          return { ok: false, code: "invalid", fields: { dueInDays: ["task_due_days"] } };
        return saveWorkflowRule(
          orgSlug,
          { module: choices.module, ...head, trigger, branches: input },
          rule && { id: rule.id, revision: rule.revision },
        );
      }}
    >
      <section aria-label={t("automation.when.title")} className={cardClass}>
        <h3 className="text-lg font-semibold text-text">{t("automation.when.title")}</h3>
        <TriggerEditor trigger={trigger} choices={choices} onChange={setTrigger} />
      </section>
      {branches.map((branch, index) => {
        const count = index + 1;
        const title = t("automation.condition", { count });
        return (
          <section key={branch.key} aria-label={title} className={cardClass}>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-text">{title}</h3>
              {branches.length > 1 && (
                <Button
                  variant="ghost"
                  aria-label={t("automation.removeCondition", { count })}
                  onPress={() => setBranches(branches.filter((other) => other.key !== branch.key))}
                >
                  {t("criteria.remove")}
                </Button>
              )}
            </div>
            <ConditionEditor
              choices={choices}
              draft={branch.condition}
              count={count}
              first={index === 0}
              onChange={(condition) => update(branch.key, { condition })}
            />
            <ActionList
              label={t("automation.instant")}
              actions={branch.actions}
              choices={choices}
              deleting={deleting}
              onChange={(actions) => update(branch.key, { actions })}
            />
            {!deleting && (
              <div className="space-y-3">
                <h4 className="text-md font-semibold text-text">{t("automation.scheduled")}</h4>
                {branch.scheduled.map((scheduled, position) => (
                  <Schedule
                    key={scheduled.id}
                    scheduled={scheduled}
                    count={position + 1}
                    choices={choices}
                    onChange={(next) =>
                      update(branch.key, {
                        scheduled: branch.scheduled.map((other) =>
                          other.id === scheduled.id ? next : other,
                        ),
                      })
                    }
                    onRemove={() =>
                      update(branch.key, {
                        scheduled: branch.scheduled.filter(({ id }) => id !== scheduled.id),
                      })
                    }
                  />
                ))}
                <Button
                  variant="ghost"
                  isDisabled={branch.scheduled.length >= 5}
                  onPress={() =>
                    update(branch.key, { scheduled: [...branch.scheduled, newSchedule()] })
                  }
                >
                  {t("automation.addSchedule")}
                </Button>
              </div>
            )}
          </section>
        );
      })}
      <Button
        variant="secondary"
        isDisabled={branches.length >= 20}
        onPress={() => setBranches([...branches, emptyBranch(true)])}
      >
        {t("automation.addCondition")}
      </Button>
      {rule && <ExecutionLog orgSlug={orgSlug} ruleId={rule.id} initial={runs} />}
    </RuleFrame>
  );
}
