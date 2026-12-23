"use client";

import {
  CIRCUIT_LIMITS,
  type CircuitArgument,
  type CircuitCase,
  type CircuitState,
  COMPARATORS,
  type StateOf,
} from "@crm/core/circuits/model";
import type { StoredFunction } from "@crm/core/functions/model";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { ArgumentValue } from "@/modules/functions/value-input";
import { freeId, newCase, newCondition } from "./draft";
import { JsonInput } from "./shared";

export interface CircuitChoices {
  /** Null for people who may not have functions run in their name. */
  functions: readonly Pick<StoredFunction, "id" | "name" | "arguments">[] | null;
  circuits: readonly Named[];
  modules: readonly string[];
}
type Change = (state: CircuitState) => void;

function PathInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (path: string) => void;
}) {
  return (
    <Labeled label={label}>
      <input
        className={`${controlClass} font-mono`}
        maxLength={500}
        spellCheck={false}
        placeholder="$"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Labeled>
  );
}

function NumberInput({
  label,
  value,
  max,
  min = 1,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <Labeled label={label}>
      <input
        type="number"
        className={controlClass}
        min={min}
        max={max}
        value={value}
        onChange={(event) =>
          onChange(Math.min(max, Math.max(min, Math.trunc(Number(event.target.value)) || min)))
        }
      />
    </Labeled>
  );
}

/** Which state comes next: by choosing it here, or by drawing the line. */
function Target({
  label,
  value,
  self,
  states,
  none,
  onChange,
}: {
  label: string;
  value: string | null;
  self: string;
  states: readonly CircuitState[];
  none: string;
  onChange: (id: string | null) => void;
}) {
  return (
    <Choice
      label={label}
      value={value ?? ""}
      options={[
        { id: "", label: none },
        ...states.filter(({ id }) => id !== self).map(({ id, name }) => ({ id, label: name })),
      ]}
      onChange={(id) => onChange(id || null)}
    />
  );
}

function Group({
  title,
  onRemove,
  removeLabel,
  children,
}: {
  title: string;
  onRemove?: () => void;
  removeLabel?: string;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <fieldset aria-label={title} className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-text">{title}</span>
        {onRemove && (
          <Button variant="ghost" size="sm" aria-label={removeLabel} onPress={onRemove}>
            {t("criteria.remove")}
          </Button>
        )}
      </div>
      {children}
    </fieldset>
  );
}

function FunctionFields({
  state,
  choices: { functions, modules },
  onChange,
}: {
  state: StateOf<"function">;
  choices: CircuitChoices;
  onChange: Change;
}) {
  const t = useUiTranslations();
  if (!functions)
    return <p className="text-sm text-danger">{t("circuits.problem.function_admin")}</p>;
  const chosen = functions.find(({ id }) => id === state.functionId);
  const setArgument = (name: string, from: CircuitArgument["from"] | null) =>
    onChange({
      ...state,
      arguments: [
        ...state.arguments.filter((argument) => argument.name !== name),
        ...(from ? [{ name, from }] : []),
      ],
    });
  return (
    <>
      <Choice
        label={t("circuits.kind.function")}
        value={state.functionId}
        options={[
          { id: "", label: t("circuits.chooseFunction") },
          ...functions.map(({ id, name }) => ({ id, label: name })),
        ]}
        onChange={(functionId) => onChange({ ...state, functionId, arguments: [] })}
      />
      {!functions.length && <p className="text-sm text-text-muted">{t("circuits.noFunctions")}</p>}
      {chosen?.arguments.map(({ name, type, value }) => {
        const from = state.arguments.find((argument) => argument.name === name)?.from;
        const label = `${name} (${t(`functions.types.${type}`)})`;
        return (
          <Group key={name} title={label}>
            <Choice
              label={t("circuits.valueFrom", { name })}
              value={from?.kind ?? "default"}
              options={(["default", "path", "value"] as const).map((id) => ({
                id,
                label: t(`circuits.from.${id}`),
              }))}
              onChange={(kind) =>
                setArgument(
                  name,
                  kind === "default"
                    ? null
                    : kind === "path"
                      ? { kind, path: `$.${name}` }
                      : { kind, value: (value ?? null) as never },
                )
              }
            />
            {from?.kind === "path" && (
              <PathInput
                label={t("circuits.pathOf", { name })}
                value={from.path}
                onChange={(path) => setArgument(name, { kind: "path", path })}
              />
            )}
            {from?.kind === "value" && (
              <ArgumentValue
                label={label}
                type={type}
                value={from.value}
                modules={modules}
                onChange={(next) => setArgument(name, { kind: "value", value: next as never })}
              />
            )}
          </Group>
        );
      })}
    </>
  );
}

function CaseFields({
  item,
  count,
  self,
  states,
  onChange,
  onRemove,
}: {
  item: CircuitCase;
  count: number;
  self: string;
  states: readonly CircuitState[];
  onChange: (item: CircuitCase) => void;
  onRemove?: () => void;
}) {
  const t = useUiTranslations();
  const title = t("circuits.line.case", { count });
  const set = (at: number, patch: Partial<CircuitCase["conditions"][number]>) =>
    onChange({
      ...item,
      conditions: item.conditions.map((other, index) =>
        index === at ? { ...other, ...patch } : other,
      ),
    });
  return (
    <Group
      title={title}
      onRemove={onRemove}
      removeLabel={t("circuits.removePart", { name: title })}
    >
      {item.conditions.length > 1 && (
        <Choice
          label={t("circuits.match")}
          value={item.match}
          options={(["all", "any"] as const).map((id) => ({
            id,
            label: t(`circuits.matching.${id}`),
          }))}
          onChange={(match) => onChange({ ...item, match })}
        />
      )}
      {item.conditions.map((condition, index) => {
        const number = index + 1;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id and hold no state
          <div key={index} className="space-y-2 border-l-2 border-border pl-3">
            <PathInput
              label={t("circuits.conditionPath", { count: number })}
              value={condition.path}
              onChange={(path) => set(index, { path })}
            />
            <Choice
              label={t("circuits.comparator", { count: number })}
              value={condition.comparator}
              options={COMPARATORS.map((id) => ({ id, label: t(`circuits.compare.${id}`) }))}
              onChange={(comparator) => set(index, { comparator })}
            />
            {!condition.comparator.startsWith("is_") && (
              <Labeled label={t("circuits.conditionValue", { count: number })}>
                <input
                  className={controlClass}
                  maxLength={1000}
                  value={condition.value}
                  onChange={(event) => set(index, { value: event.target.value })}
                />
              </Labeled>
            )}
            {item.conditions.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("circuits.removeCondition", { count: number })}
                onPress={() =>
                  onChange({
                    ...item,
                    conditions: item.conditions.filter((_, at) => at !== index),
                  })
                }
              >
                {t("criteria.remove")}
              </Button>
            )}
          </div>
        );
      })}
      <Button
        variant="ghost"
        size="sm"
        isDisabled={item.conditions.length >= 10}
        onPress={() => onChange({ ...item, conditions: [...item.conditions, newCondition()] })}
      >
        {t("circuits.addCondition")}
      </Button>
      <Target
        label={t("circuits.goTo")}
        value={item.to}
        self={self}
        states={states}
        none={t("circuits.chooseState")}
        onChange={(to) => onChange({ ...item, to })}
      />
    </Group>
  );
}

function OwnFields({
  state,
  states,
  choices,
  onChange,
}: {
  state: CircuitState;
  states: readonly CircuitState[];
  choices: CircuitChoices;
  onChange: Change;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  switch (state.kind) {
    case "function":
      return <FunctionFields state={state} choices={choices} onChange={onChange} />;
    case "circuit":
      return (
        <Choice
          label={t("circuits.kind.circuit")}
          value={state.circuitId}
          options={[
            { id: "", label: t("circuits.chooseCircuit") },
            ...choices.circuits.map(({ id, name }) => ({ id, label: name })),
          ]}
          onChange={(circuitId) => onChange({ ...state, circuitId })}
        />
      );
    case "record":
      return (
        <>
          <Choice
            label={t("automation.module")}
            value={state.module}
            options={[
              { id: "", label: t("automation.chooseModule") },
              ...choices.modules.map((id) => ({ id, label: display.getModulePlural(id) })),
            ]}
            onChange={(module) => onChange({ ...state, module })}
          />
          <PathInput
            label={t("circuits.recordPath")}
            value={state.recordPath}
            onChange={(recordPath) => onChange({ ...state, recordPath })}
          />
        </>
      );
    case "user":
      return (
        <>
          <Choice
            label={t("circuits.whichUser")}
            value={state.userPath === null ? "self" : "path"}
            options={(["self", "path"] as const).map((id) => ({
              id,
              label: t(`circuits.user.${id}`),
            }))}
            onChange={(id) => onChange({ ...state, userPath: id === "self" ? null : "$.userId" })}
          />
          {state.userPath !== null && (
            <PathInput
              label={t("circuits.userPath")}
              value={state.userPath}
              onChange={(userPath) => onChange({ ...state, userPath })}
            />
          )}
        </>
      );
    case "pass":
      return (
        <>
          <Choice
            label={t("circuits.passes")}
            value={state.value === undefined ? "same" : "value"}
            options={(["same", "value"] as const).map((id) => ({
              id,
              label: t(`circuits.pass.${id}`),
            }))}
            onChange={(id) => {
              const { value: _value, ...rest } = state;
              onChange(id === "same" ? rest : { ...rest, value: {} });
            }}
          />
          {state.value !== undefined && (
            <JsonInput
              label={t("circuits.fixedValue")}
              value={state.value}
              onChange={(read) => read && onChange({ ...state, value: read.value as never })}
            />
          )}
        </>
      );
    case "branch":
      return (
        <>
          {state.cases.map((item, index) => (
            <CaseFields
              key={item.id}
              item={item}
              count={index + 1}
              self={state.id}
              states={states}
              onChange={(next) =>
                onChange({
                  ...state,
                  cases: state.cases.map((other) => (other.id === item.id ? next : other)),
                })
              }
              onRemove={
                state.cases.length > 1
                  ? () =>
                      onChange({
                        ...state,
                        cases: state.cases.filter(({ id }) => id !== item.id),
                      })
                  : undefined
              }
            />
          ))}
          <Button
            variant="ghost"
            isDisabled={state.cases.length >= 10}
            onPress={() =>
              onChange({
                ...state,
                cases: [...state.cases, newCase(state.cases.map(({ id }) => id))],
              })
            }
          >
            {t("circuits.addCase")}
          </Button>
          <Target
            label={t("circuits.line.otherwise")}
            value={state.otherwise}
            self={state.id}
            states={states}
            none={t("circuits.chooseState")}
            onChange={(otherwise) => onChange({ ...state, otherwise })}
          />
        </>
      );
    case "parallel":
      return (
        <>
          <p className="text-sm text-text-muted">{t("circuits.pathsHint")}</p>
          {state.paths.map((item, index) => {
            const name = t("circuits.line.path", { count: index + 1 });
            return (
              <div key={item.id} className="flex items-end gap-2">
                <Target
                  label={name}
                  value={item.start}
                  self={state.id}
                  states={states}
                  none={t("circuits.chooseState")}
                  onChange={(start) =>
                    onChange({
                      ...state,
                      paths: state.paths.map((other) =>
                        other.id === item.id ? { ...other, start } : other,
                      ),
                    })
                  }
                />
                {state.paths.length > 2 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("circuits.removePart", { name })}
                    onPress={() =>
                      onChange({
                        ...state,
                        paths: state.paths.filter(({ id }) => id !== item.id),
                      })
                    }
                  >
                    {t("criteria.remove")}
                  </Button>
                )}
              </div>
            );
          })}
          <Button
            variant="ghost"
            isDisabled={state.paths.length >= CIRCUIT_LIMITS.paths}
            onPress={() =>
              onChange({
                ...state,
                paths: [
                  ...state.paths,
                  {
                    id: freeId(
                      "p",
                      state.paths.map(({ id }) => id),
                    ),
                    start: null,
                  },
                ],
              })
            }
          >
            {t("circuits.addPath")}
          </Button>
        </>
      );
    case "batch":
      return (
        <>
          <p className="text-sm text-text-muted">
            {t("circuits.batchHint", { count: CIRCUIT_LIMITS.items })}
          </p>
          <PathInput
            label={t("circuits.itemsPath")}
            value={state.itemsPath}
            onChange={(itemsPath) => onChange({ ...state, itemsPath })}
          />
          <Target
            label={t("circuits.line.item")}
            value={state.start}
            self={state.id}
            states={states}
            none={t("circuits.chooseState")}
            onChange={(start) => onChange({ ...state, start })}
          />
          <NumberInput
            label={t("circuits.together")}
            value={state.together}
            max={CIRCUIT_LIMITS.together}
            onChange={(together) => onChange({ ...state, together })}
          />
        </>
      );
    case "wait": {
      const { until } = state;
      return (
        <>
          <p className="text-sm text-text-muted">
            {t("circuits.waitHint", { count: CIRCUIT_LIMITS.waitDays })}
          </p>
          <Choice
            label={t("circuits.waits")}
            value={until.kind}
            options={(["time", "path"] as const).map((id) => ({
              id,
              label: t(`circuits.wait.${id}`),
            }))}
            onChange={(kind) =>
              onChange({
                ...state,
                until:
                  kind === "time" ? { kind, amount: 1, unit: "hours" } : { kind, path: "$.date" },
              })
            }
          />
          {until.kind === "time" ? (
            <div className="flex items-end gap-2">
              <NumberInput
                label={t("circuits.amount")}
                value={until.amount}
                max={100_000}
                onChange={(amount) => onChange({ ...state, until: { ...until, amount } })}
              />
              <Choice
                label={t("circuits.unit")}
                value={until.unit}
                options={(["seconds", "minutes", "hours", "days"] as const).map((id) => ({
                  id,
                  label: t(`circuits.units.${id}`),
                }))}
                onChange={(unit) => onChange({ ...state, until: { ...until, unit } })}
              />
            </div>
          ) : (
            <PathInput
              label={t("circuits.datePath")}
              value={until.path}
              onChange={(path) => onChange({ ...state, until: { ...until, path } })}
            />
          )}
        </>
      );
    }
    case "success":
      return (
        <PathInput
          label={t("circuits.outputPath")}
          value={state.outputPath}
          onChange={(outputPath) => onChange({ ...state, outputPath })}
        />
      );
    case "failure":
      return (
        <>
          <Labeled label={t("circuits.errorName")}>
            <input
              className={controlClass}
              maxLength={100}
              value={state.error}
              onChange={(event) => onChange({ ...state, error: event.target.value })}
            />
          </Labeled>
          <Labeled label={t("circuits.errorMessage")}>
            <textarea
              className={`${controlClass} h-auto py-2`}
              rows={2}
              maxLength={1000}
              value={state.message}
              onChange={(event) => onChange({ ...state, message: event.target.value })}
            />
          </Labeled>
        </>
      );
    case "organization":
      return <p className="text-sm text-text-muted">{t("circuits.organizationHint")}</p>;
  }
}

/** Everything about one state. */
export function StatePanel({
  state,
  states,
  isStart,
  choices,
  onChange,
  onStart,
  onRemove,
}: {
  state: CircuitState;
  states: readonly CircuitState[];
  isStart: boolean;
  choices: CircuitChoices;
  onChange: Change;
  onStart: () => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="space-y-5">
      <h3 className="text-lg font-semibold text-text">{t(`circuits.kind.${state.kind}`)}</h3>
      <p className="text-sm text-text-muted">{t(`circuits.kindText.${state.kind}`)}</p>
      <Labeled label={t("circuits.stateName")}>
        <input
          className={controlClass}
          maxLength={80}
          value={state.name}
          onChange={(event) => onChange({ ...state, name: event.target.value })}
        />
      </Labeled>
      <OwnFields state={state} states={states} choices={choices} onChange={onChange} />
      {"to" in state && (
        <Target
          label={t("circuits.line.next")}
          value={state.to}
          self={state.id}
          states={states}
          none={t("circuits.ends")}
          onChange={(to) => onChange({ ...state, to })}
        />
      )}
      {"inputPath" in state && (
        <Group title={t("circuits.dataTitle")}>
          <p className="text-sm text-text-muted">{t("circuits.dataHint")}</p>
          <PathInput
            label={t("circuits.inputPath")}
            value={state.inputPath}
            onChange={(inputPath) => onChange({ ...state, inputPath })}
          />
          <label className="flex items-center gap-2 text-md text-text">
            <input
              type="checkbox"
              checked={state.resultPath !== null}
              onChange={(event) =>
                onChange({ ...state, resultPath: event.target.checked ? "$" : null })
              }
            />
            {t("circuits.keepResult")}
          </label>
          {state.resultPath !== null && (
            <PathInput
              label={t("circuits.resultPath")}
              value={state.resultPath}
              onChange={(resultPath) => onChange({ ...state, resultPath })}
            />
          )}
          <PathInput
            label={t("circuits.outputPath")}
            value={state.outputPath}
            onChange={(outputPath) => onChange({ ...state, outputPath })}
          />
        </Group>
      )}
      {"onFailure" in state && (
        <Group title={t("circuits.troubleTitle")}>
          <NumberInput
            label={t("circuits.retries")}
            value={state.onFailure.retries}
            min={0}
            max={CIRCUIT_LIMITS.retries}
            onChange={(retries) =>
              onChange({ ...state, onFailure: { ...state.onFailure, retries } })
            }
          />
          {state.onFailure.retries > 0 && (
            <NumberInput
              label={t("circuits.delay")}
              value={state.onFailure.delaySeconds}
              max={86_400}
              onChange={(delaySeconds) =>
                onChange({ ...state, onFailure: { ...state.onFailure, delaySeconds } })
              }
            />
          )}
          <Target
            label={t("circuits.line.failure")}
            value={state.onFailure.fallback}
            self={state.id}
            states={states}
            none={t("circuits.runFails")}
            onChange={(fallback) =>
              onChange({ ...state, onFailure: { ...state.onFailure, fallback } })
            }
          />
          <p className="text-sm text-text-muted">{t("circuits.fallbackHint")}</p>
        </Group>
      )}
      <div className="flex flex-wrap gap-2">
        {!isStart && (
          <Button variant="secondary" size="sm" onPress={onStart}>
            {t("circuits.makeStart")}
          </Button>
        )}
        <Button variant="ghost" size="sm" onPress={onRemove}>
          {t("circuits.removeState")}
        </Button>
      </div>
    </div>
  );
}
