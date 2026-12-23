"use client";

import {
  type ComponentDefinition,
  type ComponentQuery,
  type ComponentVariable,
  namesOf,
  UI_COMPONENT_LIMITS,
  VARIABLE_TYPES,
} from "@crm/core/ui-components/model";
import { useState } from "react";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { Check, NumberBox, Pick, TextBox } from "@/modules/canvas/editor/controls";
import { freeName } from "./templates";
import type { StoredQueryChoice } from "./types";

const EXAMPLE = "{{ input1.value }}";
const NAME = /^[a-z][A-Za-z0-9_]{0,29}$/;
const put = <T,>(items: readonly T[], at: number, next: T | null): T[] =>
  items.flatMap((item, index) => (index === at ? (next ?? []) : [item]));

export function QueriesPanel({
  orgSlug,
  definition,
  stored,
  onChange,
}: {
  orgSlug: string;
  definition: ComponentDefinition;
  stored: readonly StoredQueryChoice[];
  onChange: (queries: readonly ComponentQuery[]) => void;
}) {
  const t = useUiTranslations();
  const { queries } = definition;
  const taken = new Set(namesOf(definition).map(({ name }) => name));
  return (
    <div className="ce-list ui-builder-panel">
      <p className="ce-hint">{t("uiBuilder.queries.hint", { example: EXAMPLE })}</p>
      {stored.length ? null : (
        <p className="ce-hint">
          {t("uiBuilder.queries.none")}{" "}
          <Link href={`/crm/${orgSlug}/settings/queries`}>{t("uiBuilder.queries.open")}</Link>
        </p>
      )}
      {queries.map((query, at) => {
        const change = (next: Partial<ComponentQuery>) =>
          onChange(put(queries, at, { ...query, ...next }));
        const params = stored.find(({ apiName }) => apiName === query.query)?.params ?? [];
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: its name changes while it is typed
          <details key={at} open className="ui-builder-item">
            <summary>{query.name}</summary>
            <TextBox
              label={t("uiBuilder.queries.name")}
              value={query.name}
              maxLength={30}
              onChange={(name) => {
                if (NAME.test(name)) change({ name });
              }}
            />
            <Pick
              label={t("uiBuilder.queries.stored")}
              value={query.query}
              options={[
                { id: "", label: t("uiBuilder.element.none") },
                ...stored.map(({ apiName, name }) => ({ id: apiName, label: name })),
                ...(query.query && !stored.some(({ apiName }) => apiName === query.query)
                  ? [{ id: query.query, label: query.query }]
                  : []),
              ]}
              onChange={(next) => {
                const wanted = stored.find(({ apiName }) => apiName === next)?.params ?? [];
                change({
                  query: next,
                  params: Object.fromEntries(
                    wanted.map((name) => [name, query.params[name] ?? ""]),
                  ),
                });
              }}
            />
            {[...new Set([...params, ...Object.keys(query.params)])].map((name) => (
              <TextBox
                key={name}
                label={t("uiBuilder.queries.param", { name })}
                value={query.params[name] ?? ""}
                maxLength={2000}
                placeholder={EXAMPLE}
                onChange={(text) => change({ params: { ...query.params, [name]: text } })}
              />
            ))}
            <Pick
              label={t("uiBuilder.queries.run")}
              value={query.run}
              options={(["auto", "event"] as const).map((id) => ({
                ...{ id, label: t(`uiBuilder.queries.runs.${id}`) },
              }))}
              onChange={(run) => change({ run })}
            />
            <Check
              label={t("uiBuilder.queries.onLoad")}
              checked={query.onLoad}
              onChange={(onLoad) => change({ onLoad })}
            />
            {query.run === "auto" ? (
              <NumberBox
                label={t("uiBuilder.queries.delay")}
                value={query.delay}
                min={0}
                max={UI_COMPONENT_LIMITS.delay}
                onChange={(delay) => change({ delay: delay ?? 0 })}
              />
            ) : null}
            <button
              type="button"
              className="ui-builder-link"
              onClick={() => onChange(put(queries, at, null))}
            >
              {t("uiBuilder.queries.remove", { name: query.name })}
            </button>
          </details>
        );
      })}
      {queries.length < UI_COMPONENT_LIMITS.queries ? (
        <button
          type="button"
          className="ui-builder-link"
          onClick={() =>
            onChange([
              ...queries,
              {
                ...{ name: freeName("query", taken), query: "", params: {} },
                ...{ run: "auto", onLoad: true, delay: 300 },
              },
            ])
          }
        >
          {t("uiBuilder.queries.add")}
        </button>
      ) : null}
    </div>
  );
}

const SPOTS = {
  input: "value",
  table: "selected",
  list: "selected",
  query: "result",
  variable: "",
} as const;

/** The variables, and every name an expression can use. */
export function VariablesPanel({
  definition,
  onChange,
}: {
  definition: ComponentDefinition;
  onChange: (variables: readonly ComponentVariable[]) => void;
}) {
  const t = useUiTranslations();
  const [copied, setCopied] = useState("");
  const { variables } = definition;
  const names = namesOf(definition);
  const taken = new Set(names.map(({ name }) => name));
  const texts = [
    ...names.map(({ name, kind }) => {
      const spot = SPOTS[kind];
      return `{{ ${name}${spot ? `.${spot}` : ""} }}`;
    }),
    "{{ user.name }}",
  ];
  return (
    <div className="ce-list ui-builder-panel">
      <p className="ce-hint">{t("uiBuilder.variables.hint")}</p>
      {variables.map((variable, at) => {
        const change = (next: Partial<ComponentVariable>) =>
          onChange(put(variables, at, { ...variable, ...next }));
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: its name changes while it is typed
          <details key={at} open className="ui-builder-item">
            <summary>{variable.name}</summary>
            <TextBox
              label={t("uiBuilder.element.key")}
              value={variable.name}
              maxLength={30}
              onChange={(name) => {
                if (NAME.test(name)) change({ name });
              }}
            />
            <TextBox
              label={t("uiBuilder.element.label")}
              value={variable.label}
              maxLength={80}
              onChange={(label) => {
                if (label.trim()) change({ label });
              }}
            />
            <Pick
              label={t("uiBuilder.variables.type")}
              value={variable.type}
              options={VARIABLE_TYPES.map((id) => ({ id, label: t(`uiBuilder.types.${id}`) }))}
              onChange={(type) => change({ type })}
            />
            <Check
              label={t("uiBuilder.variables.required")}
              checked={variable.required}
              onChange={(required) => change({ required })}
            />
            <TextBox
              label={t("uiBuilder.variables.sample")}
              value={variable.sample}
              maxLength={500}
              onChange={(sample) => change({ sample })}
            />
            <button
              type="button"
              className="ui-builder-link"
              onClick={() => onChange(put(variables, at, null))}
            >
              {t("uiBuilder.variables.remove", { name: variable.name })}
            </button>
          </details>
        );
      })}
      {variables.length < UI_COMPONENT_LIMITS.variables ? (
        <button
          type="button"
          className="ui-builder-link"
          onClick={() => {
            const name = freeName("variable", taken);
            onChange([
              ...variables,
              { name, label: name, type: "text", required: false, sample: "" },
            ]);
          }}
        >
          {t("uiBuilder.variables.add")}
        </button>
      ) : null}
      <h3>{t("uiBuilder.variables.names")}</h3>
      <p className="ce-hint">
        {t("uiBuilder.variables.namesHint", { example: "{{ query1.result[0].Last_Name }}" })}
      </p>
      <ul>
        {texts.map((text) => (
          <li key={text}>
            <button
              type="button"
              className="ce-item"
              aria-label={t("uiBuilder.variables.copy", { name: text })}
              onClick={() =>
                void navigator.clipboard?.writeText(text).then(
                  () => setCopied(text),
                  () => {},
                )
              }
            >
              <code>{text}</code>
              {copied === text ? <small>{t("uiBuilder.variables.copied")}</small> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
