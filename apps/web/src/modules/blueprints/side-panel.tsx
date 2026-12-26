"use client";

import { BLUEPRINT_LIMITS, type BlueprintHead } from "@crm/core/blueprints/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { ActionList } from "@/modules/automation-rules/action-editor";
import { ConditionEditor } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { PeoplePicker } from "@/modules/automation-rules/people-picker";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { STATE_MIME } from "./canvas";
import { COLORS } from "./colors";
import { leavingState, type ProcessDraft, type TransitionDraft } from "./draft";
import { DuringEditor, type KioskChoice } from "./during-editor";

export interface StateOption {
  value: string;
  label: string;
}
const COLOR_NAMES = Object.keys(COLORS) as (keyof typeof COLORS)[];

/** Name, criteria and the values that can still become states. */
export function InfoPanel({
  head,
  draft,
  choices,
  facts,
  states,
  onHead,
  onChange,
  onAddState,
}: {
  head: BlueprintHead;
  draft: ProcessDraft;
  choices: EditorChoices;
  /** Module, layout and field, which stay as they were chosen. */
  facts: readonly { label: string; value: string }[];
  states: readonly StateOption[];
  onHead: (head: BlueprintHead) => void;
  onChange: (draft: ProcessDraft) => void;
  onAddState: (value: string) => void;
}) {
  const t = useUiTranslations();
  const available = states.filter(
    ({ value }) => !draft.states.some((state) => state.value === value),
  );
  return (
    <div className="space-y-5">
      <h3 className="font-semibold text-lg text-text">{t("blueprints.info")}</h3>
      <Labeled label={t("blueprints.name")}>
        <input
          className={controlClass}
          maxLength={BLUEPRINT_LIMITS.name}
          value={head.name}
          onChange={(event) => onHead({ ...head, name: event.target.value })}
        />
      </Labeled>
      <Labeled label={t("blueprints.description")}>
        <textarea
          className={controlClass}
          rows={2}
          maxLength={1000}
          value={head.description}
          onChange={(event) => onHead({ ...head, description: event.target.value })}
        />
      </Labeled>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-md text-text">
        {facts.map(({ label, value }) => (
          <div key={label} className="contents">
            <dt className="text-text-muted">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Switch
        label={t("blueprints.continuous")}
        description={t("blueprints.continuousHint")}
        isSelected={draft.continuous}
        onChange={(continuous) => onChange({ ...draft, continuous })}
      />
      <section aria-label={t("blueprints.availableStates")} className="space-y-2">
        <h4 className="font-semibold text-md text-text">{t("blueprints.availableStates")}</h4>
        <p className="text-sm text-text-muted">
          {t(available.length ? "blueprints.availableHint" : "blueprints.noneAvailable")}
        </p>
        <ul className="flex flex-wrap gap-2">
          {available.map(({ value, label }) => (
            <li key={value}>
              <button
                type="button"
                draggable
                aria-label={t("blueprints.addState", { name: label })}
                className="rounded-md border border-border bg-surface px-3 py-1 text-sm text-text hover:bg-surface-hover"
                onDragStart={(event) => event.dataTransfer.setData(STATE_MIME, value)}
                onClick={() => onAddState(value)}
              >
                + {label}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label={t("blueprints.criteria")}>
        <h4 className="mb-2 font-semibold text-md text-text">{t("blueprints.criteria")}</h4>
        <ConditionEditor
          choices={choices}
          draft={draft.criteria}
          count={1}
          first
          onChange={(criteria) => onChange({ ...draft, criteria })}
        />
      </section>
    </div>
  );
}

export function StatePanel({
  value,
  label,
  draft,
  labels,
  onConnect,
  onOpen,
  onRemove,
}: {
  value: string;
  label: string;
  draft: ProcessDraft;
  labels: ReadonlyMap<string, string>;
  onConnect: (to: string) => void;
  onOpen: (transitionId: string) => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const [target, setTarget] = useState("");
  const leaving = leavingState(draft, value);
  // The empty value is a state too, so options are named by their place.
  const chosen = target === "" ? undefined : draft.states[Number(target)];
  return (
    <div className="space-y-5">
      <h3 className="font-semibold text-lg text-text">
        {t("blueprints.stateNamed", { name: label })}
      </h3>
      <section aria-label={t("blueprints.leaving")} className="space-y-2">
        <h4 className="font-semibold text-md text-text">{t("blueprints.leaving")}</h4>
        {leaving.length === 0 ? (
          <p className="text-sm text-text-muted">{t("blueprints.endState")}</p>
        ) : (
          <ul className="space-y-1">
            {leaving.map(({ id, name, to }) => (
              <li key={id}>
                <Button variant="ghost" size="sm" onPress={() => onOpen(id)}>
                  {name} → {labels.get(to) ?? to}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="flex items-end gap-2">
        <Choice
          label={t("blueprints.newTransitionTo")}
          value={target}
          options={[
            { id: "", label: t("blueprints.chooseState") },
            ...draft.states.map((state, index) => ({
              id: String(index),
              label: labels.get(state.value) ?? state.value,
            })),
          ]}
          onChange={setTarget}
        />
        <Button
          variant="secondary"
          isDisabled={!chosen || draft.transitions.length >= BLUEPRINT_LIMITS.transitions}
          onPress={() => {
            if (chosen) onConnect(chosen.value);
          }}
        >
          {t("blueprints.addTransition")}
        </Button>
      </div>
      <Button variant="secondary" onPress={onRemove}>
        {t("blueprints.removeState")}
      </Button>
    </div>
  );
}

export function TransitionPanel({
  transition,
  draft,
  labels,
  choices,
  processField,
  kiosks,
  widgets,
  onChange,
  onRemove,
}: {
  transition: TransitionDraft;
  draft: ProcessDraft;
  labels: ReadonlyMap<string, string>;
  choices: EditorChoices;
  processField: string;
  kiosks: readonly KioskChoice[];
  widgets: readonly { id: string; name: string }[];
  onChange: (transition: TransitionDraft) => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const name = (value: string) => labels.get(value) ?? value;
  const indexOf = (value: string | undefined) =>
    String(draft.states.findIndex((state) => state.value === value));
  const states = draft.states.map((state, index) => ({
    id: String(index),
    label: name(state.value),
  }));
  const { common, fromAll, from, to } = transition;
  return (
    <div className="space-y-5">
      <h3 className="font-semibold text-lg text-text">
        {t("blueprints.transitionNamed", { name: transition.name })}
      </h3>
      <Labeled label={t("blueprints.transitionName")}>
        <input
          className={controlClass}
          maxLength={BLUEPRINT_LIMITS.transitionName}
          value={transition.name}
          onChange={(event) => onChange({ ...transition, name: event.target.value })}
        />
      </Labeled>
      <Choice
        label={t("blueprints.color")}
        value={transition.color}
        options={COLOR_NAMES.map((id) => ({ id, label: t(`blueprints.colors.${id}`) }))}
        onChange={(color) => onChange({ ...transition, color })}
      />
      <Labeled label={t("blueprints.description")}>
        <textarea
          className={controlClass}
          rows={2}
          maxLength={1000}
          value={transition.description}
          onChange={(event) => onChange({ ...transition, description: event.target.value })}
        />
      </Labeled>
      <label className="flex items-center gap-2 text-md text-text">
        <input
          type="checkbox"
          checked={common}
          onChange={(event) =>
            onChange(
              event.target.checked
                ? { ...transition, common: true }
                : { ...transition, common: false, fromAll: false, from: from.slice(0, 1) },
            )
          }
        />
        {t("blueprints.common")}
      </label>
      {common ? (
        <fieldset className="space-y-1 text-md text-text">
          <legend className="mb-1 text-sm text-text-muted">{t("blueprints.fromStates")}</legend>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={fromAll}
              onChange={(event) => onChange({ ...transition, fromAll: event.target.checked })}
            />
            {t("blueprints.fromAll")}
          </label>
          {!fromAll &&
            draft.states.map(({ value }) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={from.includes(value)}
                  onChange={(event) =>
                    onChange({
                      ...transition,
                      from: event.target.checked
                        ? [...from, value]
                        : from.filter((other) => other !== value),
                    })
                  }
                />
                {name(value)}
              </label>
            ))}
        </fieldset>
      ) : (
        <Choice
          label={t("blueprints.fromState")}
          value={indexOf(from[0])}
          options={states}
          onChange={(index) =>
            onChange({ ...transition, from: [draft.states[Number(index)]?.value ?? ""] })
          }
        />
      )}
      <Choice
        label={t("blueprints.toState")}
        value={indexOf(to)}
        options={states}
        onChange={(index) =>
          onChange({ ...transition, to: draft.states[Number(index)]?.value ?? "" })
        }
      />
      <Tabs>
        <TabList aria-label={t("blueprints.settingsOf")}>
          <Tab id="before">{t("blueprints.before")}</Tab>
          <Tab id="during">{t("blueprints.during")}</Tab>
          <Tab id="after">{t("blueprints.after")}</Tab>
        </TabList>
        <TabPanel id="before">
          <div className="space-y-4">
            <PeoplePicker
              dynamic="record_owner"
              label={t("blueprints.owners")}
              choices={choices}
              value={transition.owners}
              onChange={(owners) => onChange({ ...transition, owners })}
            />
            <p className="text-sm text-text-muted">{t("blueprints.ownersHint")}</p>
            <h4 className="font-semibold text-md text-text">
              {t("blueprints.transitionCriteria")}
            </h4>
            <ConditionEditor
              choices={choices}
              draft={transition.criteria}
              count={1}
              first
              onChange={(criteria) => onChange({ ...transition, criteria })}
            />
          </div>
        </TabPanel>
        <TabPanel id="during">
          <DuringEditor
            choices={choices}
            processField={processField}
            items={transition.during}
            kiosks={kiosks}
            widgets={widgets}
            onChange={(during) => onChange({ ...transition, during })}
          />
        </TabPanel>
        <TabPanel id="after">
          <ActionList
            label={t("blueprints.afterActions")}
            actions={transition.after}
            choices={choices}
            deleting={false}
            functions={false}
            onChange={(after) => onChange({ ...transition, after })}
          />
        </TabPanel>
      </Tabs>
      <Button variant="secondary" onPress={onRemove}>
        {t("blueprints.removeTransition")}
      </Button>
    </div>
  );
}
