"use client";

import { CANVAS_ICONS, type CanvasIcon, type PartOf } from "@crm/core/canvas/model";
import type { ModuleApiName } from "@crm/core/records";
import {
  type ComponentQuery,
  type ElementAction,
  type ElementOf,
  INPUT_KINDS,
} from "@crm/core/ui-components/model";
import { useUiTranslations } from "@/i18n/client-provider";
import { useViews } from "@/lib/api/client/hooks";
import { Check, Group, NumberBox, Pick, TextBox } from "@/modules/canvas/editor/controls";
import { BothTexts } from "@/modules/canvas/editor/inspector";
import type { StoredQueryChoice } from "./types";

const CHOSEN = "{{ table1.selected.id }}";
type Choice = { id: string; label: string };
export interface Surroundings {
  /** Queries of the component. */
  queries: readonly ComponentQuery[];
  stored: readonly StoredQueryChoice[];
  modules: readonly Choice[];
  /** Names of the inputs a button can fill. */
  inputs: readonly string[];
}
type Patch<E> = (changes: Partial<E>) => void;

/** The settings of an input, table, list or button. */
export function ElementProperties({
  part,
  onChange,
  ...around
}: Surroundings & {
  part: PartOf<"element">;
  onChange: (element: PartOf<"element">["element"], key?: string) => void;
}) {
  const { element } = part;
  // Typing a name or a text is one step back, whatever the setting.
  const patch = (changes: object) =>
    onChange({ ...element, ...changes } as typeof element, Object.keys(changes).join());
  switch (element.kind) {
    case "input":
      return <InputProperties element={element} patch={patch} />;
    case "table":
      return <TableProperties element={element} patch={patch} {...around} />;
    case "list":
      return <ListProperties element={element} patch={patch} {...around} />;
    case "button":
      return <ButtonProperties element={element} patch={patch} {...around} />;
  }
}

/** The name of a part in expressions; what cannot be a name waits until it can. */
function KeyBox({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  const t = useUiTranslations();
  return (
    <>
      <TextBox
        label={t("uiBuilder.element.key")}
        value={value}
        maxLength={30}
        onChange={(next) => {
          if (/^[a-z][A-Za-z0-9_]{0,29}$/.test(next)) onChange(next);
        }}
      />
      <p className="ce-hint">{t("uiBuilder.element.keyHint")}</p>
    </>
  );
}
const withEmpty = (label: string, choices: readonly Choice[], value: string): Choice[] => [
  { id: "", label },
  ...choices,
  ...(value && !choices.some(({ id }) => id === value) ? [{ id: value, label: value }] : []),
];

function InputProperties({
  element,
  patch,
}: {
  element: ElementOf<"input">;
  patch: Patch<ElementOf<"input">>;
}) {
  const t = useUiTranslations();
  return (
    <>
      <BothTexts
        label={t("uiBuilder.element.label")}
        value={element.label}
        onChange={(label) => patch({ label: label ?? { text: "" } })}
      />
      <KeyBox value={element.key} onChange={(key) => patch({ key })} />
      <Pick
        label={t("uiBuilder.element.kind")}
        value={element.input}
        options={INPUT_KINDS.map((id) => ({ id, label: t(`uiBuilder.elements.${id}`) }))}
        onChange={(input) => patch({ input })}
      />
      {element.input === "select" ? (
        <TextBox
          label={t("uiBuilder.element.options")}
          long
          maxLength={5000}
          value={element.options.join("\n")}
          onChange={(text) => {
            const options = text
              .split("\n")
              .map((line) => line.trim().slice(0, 120))
              .filter(Boolean);
            // A line that is still being typed must not take the caret away.
            if (options.join() !== element.options.join())
              patch({ options: [...new Set(options)].slice(0, 100) });
          }}
        />
      ) : null}
      <TextBox
        label={t("uiBuilder.element.start")}
        value={element.start}
        maxLength={2000}
        onChange={(start) => patch({ start })}
      />
    </>
  );
}

function TableProperties({
  element,
  patch,
  queries,
  stored,
}: Surroundings & { element: ElementOf<"table">; patch: Patch<ElementOf<"table">> }) {
  const t = useUiTranslations();
  const query = queries.find(({ name }) => name === element.query)?.query;
  const known = stored.find(({ apiName }) => apiName === query)?.columns ?? [];
  const chosen = element.columns.map(({ field }) => field);
  return (
    <>
      <KeyBox value={element.key} onChange={(key) => patch({ key })} />
      <Pick
        label={t("uiBuilder.element.query")}
        value={element.query}
        options={withEmpty(
          t("uiBuilder.element.none"),
          queries.map(({ name }) => ({ id: name, label: name })),
          element.query,
        )}
        onChange={(next) => patch({ query: next, columns: [] })}
      />
      <NumberBox
        label={t("uiBuilder.element.rows")}
        value={element.rows}
        min={1}
        max={100}
        onChange={(rows) => rows && patch({ rows })}
      />
      <Group title={t("uiBuilder.element.columns")}>
        <p className="ce-hint">{t("uiBuilder.element.columnsHint")}</p>
        {[...new Set([...chosen, ...known])].map((field) => {
          const column = element.columns.find((item) => item.field === field);
          return (
            <div key={field}>
              <Check
                label={field}
                checked={column !== undefined}
                onChange={(on) =>
                  patch({
                    columns: on
                      ? [...element.columns, { field, title: { text: field } }].slice(0, 20)
                      : element.columns.filter((item) => item.field !== field),
                  })
                }
              />
              {column ? (
                <BothTexts
                  label={t("uiBuilder.element.columnTitle", { name: field })}
                  value={column.title}
                  onChange={(title) =>
                    patch({
                      columns: element.columns.map((item) =>
                        item.field === field ? { field, title: title ?? { text: "" } } : item,
                      ),
                    })
                  }
                />
              ) : null}
            </div>
          );
        })}
      </Group>
      <BothTexts
        label={t("uiBuilder.element.empty")}
        value={element.empty}
        optional
        onChange={(empty) => patch({ empty })}
      />
    </>
  );
}

function ListProperties({
  element,
  patch,
  modules,
}: Surroundings & { element: ElementOf<"list">; patch: Patch<ElementOf<"list">> }) {
  const t = useUiTranslations();
  const views = useViews(element.module as ModuleApiName, { enabled: element.module !== "" });
  return (
    <>
      <KeyBox value={element.key} onChange={(key) => patch({ key })} />
      <Pick
        label={t("uiBuilder.element.module")}
        value={element.module}
        options={withEmpty(t("uiBuilder.element.none"), modules, element.module)}
        onChange={(module) => patch({ module, view: null })}
      />
      <Pick
        label={t("uiBuilder.element.view")}
        value={element.view ?? ""}
        options={withEmpty(
          t("uiBuilder.element.defaultView"),
          (views.data ?? []).map(({ id, name }) => ({ id, label: name })),
          element.view ?? "",
        )}
        onChange={(view) => patch({ view: view || null })}
      />
      <NumberBox
        label={t("uiBuilder.element.rows")}
        value={element.rows}
        min={1}
        max={50}
        onChange={(rows) => rows && patch({ rows })}
      />
    </>
  );
}

const DOINGS = ["run", "set", "message", "create", "record", "link", "close"] as const;
const NEW_ACTIONS: Record<(typeof DOINGS)[number], ElementAction> = {
  run: { do: "run", query: "" },
  set: { do: "set", input: "", value: "" },
  message: { do: "message", text: "" },
  create: { do: "create", module: "" },
  record: { do: "record", module: "", record: "" },
  link: { do: "link", address: "https://" },
  close: { do: "close" },
};

function ButtonProperties({
  element,
  patch,
  queries,
  modules,
  inputs,
}: Surroundings & { element: ElementOf<"button">; patch: Patch<ElementOf<"button">> }) {
  const t = useUiTranslations();
  const { actions } = element;
  const put = (at: number, next: ElementAction | null) =>
    patch({ actions: actions.flatMap((item, index) => (index === at ? (next ?? []) : item)) });
  const none = t("uiBuilder.element.none");
  return (
    <>
      <BothTexts
        label={t("uiBuilder.element.label")}
        value={element.label}
        onChange={(label) => patch({ label: label ?? { text: "" } })}
      />
      <Pick
        label={t("canvas.props.look")}
        value={element.look}
        options={(["primary", "secondary", "link"] as const).map((id) => ({
          ...{ id, label: t(`canvas.looks.${id}`) },
        }))}
        onChange={(look) => patch({ look })}
      />
      <Pick<CanvasIcon | "">
        label={t("canvas.props.icon")}
        value={element.icon ?? ""}
        options={[
          { id: "", label: t("canvas.style.none") },
          ...CANVAS_ICONS.map((id) => ({ id, label: t(`canvas.icons.${id}`) })),
        ]}
        onChange={(icon) => patch({ icon: icon || undefined })}
      />
      <Group title={t("uiBuilder.element.whenPressed")}>
        {actions.map((action, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an action has nothing else of its own
          <fieldset key={at} className="ui-builder-action">
            <legend className="sr-only">{t("uiBuilder.element.step", { number: at + 1 })}</legend>
            <Pick
              label={t("uiBuilder.element.step", { number: at + 1 })}
              value={action.do}
              options={DOINGS.map((id) => ({ id, label: t(`uiBuilder.doings.${id}`) }))}
              onChange={(next) => put(at, NEW_ACTIONS[next])}
            />
            {action.do === "run" ? (
              <Pick
                label={t("uiBuilder.element.query")}
                value={action.query}
                options={withEmpty(
                  none,
                  queries.map(({ name }) => ({ id: name, label: name })),
                  action.query,
                )}
                onChange={(query) => put(at, { ...action, query })}
              />
            ) : null}
            {action.do === "set" ? (
              <>
                <Pick
                  label={t("uiBuilder.elements.input")}
                  value={action.input}
                  options={withEmpty(
                    none,
                    inputs.map((id) => ({ id, label: id })),
                    action.input,
                  )}
                  onChange={(input) => put(at, { ...action, input })}
                />
                <TextBox
                  label={t("uiBuilder.element.value")}
                  value={action.value}
                  maxLength={2000}
                  onChange={(value) => put(at, { ...action, value })}
                />
              </>
            ) : null}
            {action.do === "message" ? (
              <TextBox
                label={t("uiBuilder.element.message")}
                value={action.text}
                maxLength={2000}
                onChange={(text) => put(at, { ...action, text })}
              />
            ) : null}
            {action.do === "create" || action.do === "record" ? (
              <Pick
                label={t("uiBuilder.element.module")}
                value={action.module}
                options={withEmpty(none, modules, action.module)}
                onChange={(module) => put(at, { ...action, module })}
              />
            ) : null}
            {action.do === "record" ? (
              <TextBox
                label={t("uiBuilder.element.record")}
                value={action.record}
                maxLength={2000}
                placeholder={CHOSEN}
                onChange={(record) => put(at, { ...action, record })}
              />
            ) : null}
            {action.do === "link" ? (
              <TextBox
                label={t("uiBuilder.element.address")}
                value={action.address}
                maxLength={2000}
                onChange={(address) => put(at, { ...action, address })}
              />
            ) : null}
            <button type="button" className="ui-builder-link" onClick={() => put(at, null)}>
              {t("uiBuilder.element.removeStep", { number: at + 1 })}
            </button>
          </fieldset>
        ))}
        {actions.length < 5 ? (
          <button
            type="button"
            className="ui-builder-link"
            onClick={() => patch({ actions: [...actions, NEW_ACTIONS.run] })}
          >
            {t("uiBuilder.element.addStep")}
          </button>
        ) : null}
      </Group>
    </>
  );
}
