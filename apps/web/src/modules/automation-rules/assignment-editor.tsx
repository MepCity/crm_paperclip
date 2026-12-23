"use client";

import type { StoredAssignmentRule } from "@crm/core/automation/model";
import type { RuleCriteria } from "@crm/core/automation/pattern";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { saveAssignmentRule } from "./actions";
import { ConditionEditor } from "./condition-editor";
import { Choice } from "./controls";
import { type ConditionDraft, conditionCriteria, conditionDraft, newKey } from "./draft";
import { PeoplePicker } from "./people-picker";
import { RuleFrame, type RuleHead } from "./rule-frame";
import type { EditorChoices } from "./types";

type Entry = Pick<StoredAssignmentRule["entries"][number], "id" | "recipients"> & {
  condition: ConditionDraft;
};

export function AssignmentEditor({
  orgSlug,
  choices,
  rule,
  start,
}: {
  orgSlug: string;
  choices: EditorChoices;
  rule?: StoredAssignmentRule;
  start?: Pick<RuleHead, "name" | "description">;
}) {
  const t = useUiTranslations();
  const [head, setHead] = useState<RuleHead>({
    name: rule?.name ?? start?.name ?? "",
    description: rule?.description ?? start?.description ?? "",
    active: rule?.active ?? true,
  });
  const [entries, setEntries] = useState<readonly Entry[]>(
    () =>
      rule?.entries.map(({ id, recipients, criteria }) => ({
        id,
        recipients,
        condition: conditionDraft(criteria as RuleCriteria | null),
      })) ?? [{ id: newKey(), recipients: [], condition: conditionDraft(null) }],
  );
  const [defaultOwnerId, setDefaultOwner] = useState(rule?.defaultOwnerId ?? null);
  const update = (id: string, patch: Partial<Entry>) =>
    setEntries(entries.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  const move = (from: number, to: number) => {
    const next = [...entries];
    next.splice(to, 0, ...next.splice(from, 1));
    setEntries(next);
  };
  return (
    <RuleFrame
      orgSlug={orgSlug}
      kind="assignment"
      module={choices.module}
      existing={rule && { id: rule.id, revision: rule.revision }}
      head={head}
      onHead={setHead}
      draft={[entries, defaultOwnerId]}
      onSave={() =>
        saveAssignmentRule(
          orgSlug,
          {
            module: choices.module,
            ...head,
            defaultOwnerId,
            entries: entries.map(({ id, recipients, condition }) => ({
              id,
              recipients,
              criteria: conditionCriteria(condition),
            })) as StoredAssignmentRule["entries"],
          },
          rule && { id: rule.id, revision: rule.revision },
        )
      }
    >
      {entries.map((entry, index) => {
        const count = index + 1;
        const title = t("automation.entry", { count });
        return (
          <section
            key={entry.id}
            aria-label={title}
            className="space-y-4 rounded-lg border border-border p-5"
          >
            <div className="flex items-center gap-2">
              <h3 className="grow text-lg font-semibold text-text">{title}</h3>
              <Button
                variant="ghost"
                isDisabled={index === 0}
                aria-label={t("automation.entryUp", { count })}
                onPress={() => move(index, index - 1)}
              >
                ↑
              </Button>
              <Button
                variant="ghost"
                isDisabled={index === entries.length - 1}
                aria-label={t("automation.entryDown", { count })}
                onPress={() => move(index, index + 1)}
              >
                ↓
              </Button>
              <Button
                variant="ghost"
                aria-label={t("automation.removeEntry", { count })}
                onPress={() => setEntries(entries.filter(({ id }) => id !== entry.id))}
              >
                {t("criteria.remove")}
              </Button>
            </div>
            <ConditionEditor
              choices={choices}
              draft={entry.condition}
              count={count}
              first={index === 0}
              onChange={(condition) => update(entry.id, { condition })}
            />
            <PeoplePicker
              label={t("automation.assignTo")}
              choices={choices}
              value={entry.recipients}
              onChange={(recipients) => update(entry.id, { recipients })}
            />
            <p className="text-sm text-text-muted">{t("automation.turns")}</p>
          </section>
        );
      })}
      <Button
        variant="secondary"
        isDisabled={entries.length >= 50}
        onPress={() =>
          setEntries([
            ...entries,
            { id: newKey(), recipients: [], condition: conditionDraft(null) },
          ])
        }
      >
        {t("automation.addEntry")}
      </Button>
      <Choice
        label={t("automation.defaultOwner")}
        value={defaultOwnerId ?? ""}
        options={[
          { id: "", label: t("automation.noDefault") },
          ...choices.users.map(({ id, name }) => ({ id, label: name })),
        ]}
        onChange={(id) => setDefaultOwner(id || null)}
      />
    </RuleFrame>
  );
}
