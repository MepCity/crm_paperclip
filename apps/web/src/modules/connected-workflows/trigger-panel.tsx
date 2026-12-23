"use client";

import { CONNECTED_LIMITS, NOTIFY_KINDS } from "@crm/core/automation/connected";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { ActionList } from "@/modules/automation-rules/action-editor";
import { ConditionEditor, CriteriaRows } from "@/modules/automation-rules/condition-editor";
import { Choice } from "@/modules/automation-rules/controls";
import type { EditorChoices } from "@/modules/automation-rules/types";
import {
  type CreateDraft,
  newCreate,
  newOther,
  newUpdate,
  startRows,
  type TriggerDraft,
  type UpdateDraft,
} from "./draft";
import { FieldValues } from "./field-values";

function Part({
  title,
  onRemove,
  children,
}: {
  title: string;
  onRemove: () => void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <fieldset aria-label={title} className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-text">{title}</span>
        <Button
          variant="ghost"
          aria-label={t("connected.removePart", { name: title })}
          onPress={onRemove}
        >
          {t("criteria.remove")}
        </Button>
      </div>
      {children}
    </fieldset>
  );
}

/** Everything about one trigger: when it starts, on which records, and what it does. */
export function TriggerPanel({
  trigger,
  module,
  modules,
  addable,
  choicesOf,
  onChange,
  onModule,
}: {
  trigger: TriggerDraft;
  module: string;
  /** All modules of the workflow, the primary one first. */
  modules: readonly string[];
  /** Modules a new record may be made in, also those that are not part of it yet. */
  addable: readonly string[];
  /** Undefined while the module is being read. */
  choicesOf: (module: string) => EditorChoices | undefined;
  onChange: (trigger: TriggerDraft) => void;
  /** Makes a module part of the workflow and gives its choices once they are read. */
  onModule: (module: string) => Promise<EditorChoices | undefined>;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const own = choicesOf(module);
  if (!own) return <p role="status">{t("automation.library.loading")}</p>;
  const name = (id: string) => display.getModulePlural(id);
  const create = (key: string, patch: Partial<CreateDraft>, base = trigger) =>
    onChange({
      ...base,
      creates: base.creates.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    });
  const update = (key: string, patch: Partial<UpdateDraft>) =>
    onChange({
      ...trigger,
      updates: trigger.updates.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    });
  return (
    <div className="space-y-5">
      <Choice
        label={t("connected.when")}
        value={trigger.on}
        options={(["create", "edit", "create_or_edit", "field"] as const).map((id) => ({
          id,
          label: t(`connected.on.${id}`),
        }))}
        onChange={(on) => onChange({ ...trigger, on })}
      />
      {trigger.on === "field" && (
        <Choice
          label={t("connected.changedField")}
          value={trigger.field ?? ""}
          options={[
            { id: "", label: t("criteria.selectField") },
            ...own.fields
              .filter(({ dataType }) => dataType !== "subform")
              .map((field) => ({
                id: field.apiName,
                label: display.getFieldLabel(module, field),
              })),
          ]}
          onChange={(field) => onChange({ ...trigger, field: field || null })}
        />
      )}
      <ConditionEditor
        first
        count={1}
        choices={own}
        draft={trigger.condition}
        onChange={(condition) => onChange({ ...trigger, condition })}
      />
      <section aria-label={t("connected.others")} className="space-y-3">
        <h4 className="text-md font-semibold text-text">{t("connected.others")}</h4>
        <p className="text-sm text-text-muted">{t("connected.othersHint")}</p>
        {trigger.others.map((other, index) => {
          const choices = choicesOf(other.module);
          const change = (patch: Partial<typeof other>) =>
            onChange({
              ...trigger,
              others: trigger.others.map((item) =>
                item.key === other.key ? { ...item, ...patch } : item,
              ),
            });
          return (
            <Part
              key={other.key}
              title={t("connected.otherNumber", { count: index + 1 })}
              onRemove={() =>
                onChange({
                  ...trigger,
                  others: trigger.others.filter(({ key }) => key !== other.key),
                })
              }
            >
              <Choice
                label={t("automation.module")}
                value={other.module}
                options={modules.map((id) => ({ id, label: name(id) }))}
                onChange={(of) => change({ ...newOther(of), key: other.key, match: other.match })}
              />
              <Choice
                label={t("connected.match")}
                value={other.match}
                options={(["any", "all"] as const).map((id) => ({
                  id,
                  label: t(`connected.matching.${id}`),
                }))}
                onChange={(match) => change({ match })}
              />
              {choices && (
                <CriteriaRows
                  choices={choices}
                  draft={other.condition}
                  onChange={(condition) => change({ condition })}
                />
              )}
            </Part>
          );
        })}
        {modules.length > 1 && (
          <Button
            variant="ghost"
            onPress={() =>
              onChange({
                ...trigger,
                others: [
                  ...trigger.others,
                  newOther(modules.find((id) => id !== module) ?? module),
                ],
              })
            }
          >
            {t("connected.addOther")}
          </Button>
        )}
      </section>
      <section aria-label={t("connected.creates")} className="space-y-3">
        <h4 className="text-md font-semibold text-text">{t("connected.creates")}</h4>
        {trigger.creates.map((item, index) => {
          const choices = item.module ? choicesOf(item.module) : undefined;
          return (
            <Part
              key={item.key}
              title={t("connected.createNumber", { count: index + 1 })}
              onRemove={() =>
                onChange({
                  ...trigger,
                  creates: trigger.creates.filter(({ key }) => key !== item.key),
                })
              }
            >
              <Choice
                label={t("automation.module")}
                value={item.module}
                options={[
                  { id: "", label: t("automation.chooseModule") },
                  ...addable.map((id) => ({ id, label: name(id) })),
                ]}
                onChange={(of) => {
                  create(item.key, { module: of, values: [] });
                  if (!of) return;
                  void onModule(of).then((read) => {
                    if (read)
                      create(
                        item.key,
                        { module: of, values: startRows(read.fields, module) },
                        trigger,
                      );
                  });
                }}
              />
              {choices && (
                <FieldValues
                  target={choices}
                  source={own}
                  rows={item.values}
                  onChange={(values) => create(item.key, { values })}
                />
              )}
            </Part>
          );
        })}
        <Button
          variant="ghost"
          isDisabled={trigger.creates.length >= CONNECTED_LIMITS.creates}
          onPress={() => onChange({ ...trigger, creates: [...trigger.creates, newCreate()] })}
        >
          {t("connected.addCreate")}
        </Button>
      </section>
      <section aria-label={t("connected.updates")} className="space-y-3">
        <h4 className="text-md font-semibold text-text">{t("connected.updates")}</h4>
        {trigger.updates.map((item, index) => {
          const choices = choicesOf(item.module);
          return (
            <Part
              key={item.key}
              title={t("connected.updateNumber", { count: index + 1 })}
              onRemove={() =>
                onChange({
                  ...trigger,
                  updates: trigger.updates.filter(({ key }) => key !== item.key),
                })
              }
            >
              <Choice
                label={t("automation.module")}
                value={item.module}
                options={modules.map((id) => ({ id, label: name(id) }))}
                onChange={(of) => {
                  const { key: _key, ...fresh } = newUpdate(of);
                  update(item.key, fresh);
                }}
              />
              <Choice
                label={t("connected.target")}
                value={item.target}
                options={(["all", "current", "selected"] as const)
                  .filter((id) => id !== "current" || item.module === module)
                  .map((id) => ({ id, label: t(`connected.targets.${id}`) }))}
                onChange={(target) => update(item.key, { target })}
              />
              {choices && item.target === "selected" && (
                <CriteriaRows
                  choices={choices}
                  draft={item.condition}
                  onChange={(condition) => update(item.key, { condition })}
                />
              )}
              {choices && (
                <FieldValues
                  target={choices}
                  source={own}
                  rows={item.values}
                  onChange={(values) => update(item.key, { values })}
                />
              )}
            </Part>
          );
        })}
        <Button
          variant="ghost"
          isDisabled={trigger.updates.length >= CONNECTED_LIMITS.updates}
          onPress={() => onChange({ ...trigger, updates: [...trigger.updates, newUpdate(module)] })}
        >
          {t("connected.addUpdate")}
        </Button>
      </section>
      <ActionList
        label={t("connected.notify")}
        actions={trigger.notifications}
        choices={own}
        deleting={false}
        only={NOTIFY_KINDS}
        onChange={(notifications) =>
          onChange({
            ...trigger,
            notifications: notifications.slice(0, CONNECTED_LIMITS.notifications),
          })
        }
      />
    </div>
  );
}
