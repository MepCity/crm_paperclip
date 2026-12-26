"use client";

import {
  INPUT_TYPES,
  inputField,
  KIOSK_LIMITS,
  type KioskElement,
  type KioskElementOf,
  type KioskInputType,
  type KioskItem,
  outletsOf,
  withOutlet,
} from "@crm/core/kiosks/model";
import { isFileField } from "@crm/core/records";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { Choice, controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import { ActionEditor } from "./action-editor";
import { useOutletLabel } from "./canvas";
import { type ItemKind, newButton, newItem, nextId } from "./draft";
import type { BuilderKit } from "./types";
import { Conditions, FieldNames, MergeText, ReferenceChoice, ValueEditor } from "./value-editor";

const ITEM_KINDS: readonly ItemKind[] = ["text", "input", "details", "records"];

function Tick({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-md text-text">
      <input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

/** One line per choice; empty lines and repeated ones stay visible until the kiosk is saved. */
function OptionsInput({
  options,
  onChange,
}: {
  options: readonly string[];
  onChange: (options: string[]) => void;
}) {
  const t = useUiTranslations();
  return (
    <Labeled label={t("kiosks.options")}>
      <textarea
        className={`${controlClass} h-auto py-2`}
        rows={4}
        defaultValue={options.join("\n")}
        onChange={(event) =>
          onChange(
            event.target.value
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean),
          )
        }
      />
    </Labeled>
  );
}

function ItemEditor({
  item,
  kit,
  onChange,
}: {
  item: KioskItem;
  kit: BuilderKit;
  onChange: (item: KioskItem) => void;
}) {
  const t = useUiTranslations();
  if (item.kind === "text")
    return (
      <MergeText
        label={t("kiosks.item.text")}
        value={item.text}
        kit={kit}
        rows={3}
        maxLength={4000}
        onChange={(text) => onChange({ ...item, text })}
      />
    );
  if (item.kind === "details") {
    const module = kit.sources.find(({ ref }) => ref === item.of)?.module;
    return (
      <>
        <SourceChoice
          one
          value={item.of}
          kit={kit}
          onChange={(of) => onChange({ ...item, of, fields: [] })}
        />
        {module && (
          <FieldNames
            module={module}
            names={item.fields}
            max={KIOSK_LIMITS.fields}
            kit={kit}
            onChange={(fields) => onChange({ ...item, fields })}
          />
        )}
      </>
    );
  }
  const label = (
    <Labeled label={t("kiosks.label")}>
      <input
        className={controlClass}
        maxLength={80}
        value={item.label}
        onChange={(event) => onChange({ ...item, label: event.target.value })}
      />
    </Labeled>
  );
  if (item.kind === "records")
    return (
      <>
        {label}
        <Choice
          label={t("kiosks.module")}
          value={item.module}
          options={kit.modules}
          onChange={(module) => {
            kit.load(module);
            onChange({ ...item, module, criteria: null, columns: [] });
          }}
        />
        <p className="text-sm text-text-muted">{t("kiosks.columns")}</p>
        <FieldNames
          module={item.module}
          names={item.columns}
          max={10}
          kit={kit}
          onChange={(columns) => onChange({ ...item, columns })}
        />
        <p className="text-sm text-text-muted">{t("kiosks.recordCriteria")}</p>
        <Conditions
          key={item.module}
          optional
          module={item.module}
          fields={kit.fieldsOf(item.module)}
          criteria={item.criteria as never}
          kit={kit}
          onChange={(criteria) => onChange({ ...item, criteria: criteria as never })}
        />
        <p className="text-sm text-text-muted">
          {t("kiosks.criteriaHint", { example: "$" + "{input.input1}" })}
        </p>
        <Choice
          label={t("kiosks.choose")}
          value={item.choose}
          options={(["none", "one", "many"] as const).map((id) => ({
            id,
            label: t(`kiosks.chooses.${id}`),
          }))}
          onChange={(choose) => onChange({ ...item, choose })}
        />
        {item.choose !== "none" && (
          <Tick
            label={t("kiosks.choiceRequired")}
            value={item.required}
            onChange={(required) => onChange({ ...item, required })}
          />
        )}
      </>
    );
  const chosen = item.type === "picklist" || item.type === "multiselectpicklist";
  const isFile = item.type === "file";
  const boundModule = item.bind?.module ?? "";
  const boundFileFields = boundModule ? kit.fieldsOf(boundModule).filter(isFileField) : [];
  const field = inputField(item, item.id, kit.fieldsOf);
  return (
    <>
      {label}
      <p className="text-sm text-text-muted">{t("kiosks.inputApiName", { name: item.id })}</p>
      <Labeled label={t("kiosks.type")}>
        <select
          className={controlClass}
          value={item.type}
          onChange={(event) => {
            const type = event.target.value as KioskInputType;
            onChange({
              ...item,
              type,
              value: null,
              bind: type === "file" ? (item.bind ?? null) : null,
            });
          }}
        >
          {INPUT_TYPES.map((type) => (
            <option key={type} value={type}>
              {t(`kiosks.types.${type}`)}
            </option>
          ))}
        </select>
      </Labeled>
      {isFile && (
        <>
          <Tick
            label={t("kiosks.bindFileField")}
            value={Boolean(item.bind)}
            onChange={(bound) => {
              const firstModule = kit.module ?? kit.modules[0]?.id ?? "Leads";
              if (bound) kit.load(firstModule);
              onChange({
                ...item,
                bind: bound ? { module: firstModule, field: "" } : null,
                value: null,
              });
            }}
          />
          {item.bind && (
            <>
              <Choice
                label={t("kiosks.module")}
                value={boundModule}
                options={kit.modules}
                onChange={(module) => {
                  kit.load(module);
                  onChange({ ...item, bind: { module, field: "" }, value: null });
                }}
              />
              <Choice
                label={t("kiosks.boundField")}
                value={
                  boundFileFields.some((f) => f.apiName === item.bind?.field) ? item.bind.field : ""
                }
                options={[
                  { id: "", label: t("criteria.selectField") },
                  ...boundFileFields.map((f) => ({ id: f.apiName, label: f.label })),
                ]}
                onChange={(fieldName) =>
                  onChange({
                    ...item,
                    bind: { module: item.bind?.module ?? "Leads", field: fieldName },
                    value: null,
                  })
                }
              />
            </>
          )}
          <p className="text-sm text-text-muted">
            {t("kiosks.fileLimitHint", { max: field.upload?.maxFiles ?? 5 })}
          </p>
        </>
      )}
      {chosen && (
        <OptionsInput
          key={item.id}
          options={item.options}
          onChange={(options) => onChange({ ...item, options })}
        />
      )}
      <Labeled label={t("kiosks.tooltip")}>
        <input
          className={controlClass}
          maxLength={255}
          value={item.tooltip}
          onChange={(event) => onChange({ ...item, tooltip: event.target.value })}
        />
      </Labeled>
      <Tick
        label={t("kiosks.required")}
        value={item.required}
        onChange={(required) => onChange({ ...item, required })}
      />
      <Tick
        label={t("kiosks.readOnly")}
        value={item.readOnly}
        onChange={(readOnly) => onChange({ ...item, readOnly })}
      />
      <Tick
        label={t("kiosks.hasValue")}
        value={item.value !== null}
        onChange={(has) =>
          onChange({
            ...item,
            value: has
              ? isFile
                ? { kind: "ref", ref: "" }
                : { kind: "fixed", value: null }
              : null,
          })
        }
      />
      {item.value && (
        <ValueEditor
          label={t("kiosks.firstValue")}
          module=""
          field={{ ...field, readOnly: false }}
          value={item.value}
          kit={kit}
          onChange={(value) => onChange({ ...item, value })}
        />
      )}
    </>
  );
}

/** A record, or the records of a list, that something is about. */
export function SourceChoice({
  value,
  kit,
  one = false,
  optional = false,
  module,
  label,
  onChange,
}: {
  value: string;
  kit: BuilderKit;
  /** Leaves out what stands for several records. */
  one?: boolean;
  optional?: boolean;
  /** Restricts to sources of this module. */
  module?: string;
  label?: string;
  onChange: (ref: string) => void;
}) {
  const t = useUiTranslations();
  const options = kit.sources.filter(
    ({ many, module: sourceModule }) => (!one || !many) && (!module || sourceModule === module),
  );
  return (
    <>
      <Choice
        label={label ?? t(one ? "kiosks.ofRecord" : "kiosks.ofRecords")}
        value={options.some(({ ref }) => ref === value) ? value : ""}
        options={[
          { id: "", label: t(optional ? "kiosks.noRecord" : "kiosks.chooseRecord") },
          ...options.map(({ ref, label: optionLabel }) => ({ id: ref, label: optionLabel })),
        ]}
        onChange={onChange}
      />
      {!options.length && !optional && (
        <p className="text-sm text-text-muted">{t("kiosks.noSources")}</p>
      )}
    </>
  );
}

function Part({
  title,
  position,
  onMove,
  onRemove,
  children,
}: {
  title: string;
  /** Null when the order says nothing. */
  position?: { index: number; count: number };
  onMove?: (to: number) => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  return (
    <fieldset aria-label={title} className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center gap-1">
        <span className="min-w-0 grow truncate font-semibold text-text">{title}</span>
        {position && (
          <>
            <Button
              variant="ghost"
              size="sm"
              isDisabled={position.index === 0}
              aria-label={t("kiosks.up", { name: title })}
              onPress={() => onMove?.(position.index - 1)}
            >
              ↑
            </Button>
            <Button
              variant="ghost"
              size="sm"
              isDisabled={position.index === position.count - 1}
              aria-label={t("kiosks.down", { name: title })}
              onPress={() => onMove?.(position.index + 1)}
            >
              ↓
            </Button>
          </>
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("kiosks.removeNamed", { name: title })}
          onPress={onRemove}
        >
          <X className="size-3" aria-hidden="true" />
        </Button>
      </div>
      {children}
    </fieldset>
  );
}

const moved = <T,>(list: readonly T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};
const replaced = <T extends { id: string }>(list: readonly T[], item: T): T[] =>
  list.map((other) => (other.id === item.id ? item : other));
const without = <T extends { id: string }>(list: readonly T[], id: string): T[] =>
  list.filter((other) => other.id !== id);

function ScreenEditor({
  screen,
  kit,
  onChange,
}: {
  screen: KioskElementOf<"screen">;
  kit: BuilderKit;
  onChange: (screen: KioskElement) => void;
}) {
  const t = useUiTranslations();
  const { items, buttons } = screen;
  const inputs = items.filter(({ kind }) => kind === "input").length;
  return (
    <>
      <section aria-label={t("kiosks.content")} className="space-y-3">
        <h4 className="font-semibold text-md text-text">{t("kiosks.content")}</h4>
        {items.map((item, index) => (
          <Part
            key={item.id}
            title={`${index + 1}. ${"label" in item && item.label ? item.label : t(`kiosks.item.${item.kind}`)}`}
            position={{ index, count: items.length }}
            onMove={(to) => onChange({ ...screen, items: moved(items, index, to) })}
            onRemove={() => onChange({ ...screen, items: without(items, item.id) })}
          >
            <ItemEditor
              item={item}
              kit={kit}
              onChange={(next) => onChange({ ...screen, items: replaced(items, next) })}
            />
          </Part>
        ))}
        <select
          aria-label={t("kiosks.addItem")}
          className={controlClass}
          value=""
          disabled={items.length >= KIOSK_LIMITS.items}
          onChange={(event) => {
            const kind = ITEM_KINDS.find((name) => name === event.target.value);
            if (!kind) return;
            if (kind === "records") kit.load("Leads");
            onChange({
              ...screen,
              items: [...items, newItem(kit.definition, kind, t(`kiosks.item.${kind}`))],
            });
          }}
        >
          <option value="">{t("kiosks.addItem")}</option>
          {ITEM_KINDS.map((kind) => (
            <option
              key={kind}
              value={kind}
              disabled={kind === "input" && inputs >= KIOSK_LIMITS.inputs}
            >
              {t(`kiosks.item.${kind}`)}
            </option>
          ))}
        </select>
        <p className="text-sm text-text-muted">
          {t("kiosks.inputLimit", { max: KIOSK_LIMITS.inputs })}
        </p>
      </section>
      <section aria-label={t("kiosks.buttons")} className="space-y-3">
        <h4 className="font-semibold text-md text-text">{t("kiosks.buttons")}</h4>
        {buttons.map((button, index) => (
          <Part
            key={button.id}
            title={button.label || t("kiosks.unnamed")}
            position={{ index, count: buttons.length }}
            onMove={(to) => onChange({ ...screen, buttons: moved(buttons, index, to) })}
            onRemove={() => onChange({ ...screen, buttons: without(buttons, button.id) })}
          >
            <Labeled label={t("kiosks.buttonLabel")}>
              <input
                className={controlClass}
                maxLength={40}
                value={button.label}
                onChange={(event) =>
                  onChange({
                    ...screen,
                    buttons: replaced(buttons, { ...button, label: event.target.value }),
                  })
                }
              />
            </Labeled>
            <Choice
              label={t("kiosks.buttonStyle")}
              value={button.style}
              options={(["primary", "secondary"] as const).map((id) => ({
                id,
                label: t(`kiosks.styles.${id}`),
              }))}
              onChange={(style) =>
                onChange({ ...screen, buttons: replaced(buttons, { ...button, style }) })
              }
            />
          </Part>
        ))}
        <Button
          variant="secondary"
          size="sm"
          isDisabled={buttons.length >= KIOSK_LIMITS.buttons}
          onPress={() =>
            onChange({
              ...screen,
              buttons: [...buttons, newButton(kit.definition, t("kiosks.newButton"))],
            })
          }
        >
          {t("kiosks.addButton")}
        </Button>
        <p className="text-sm text-text-muted">
          {t("kiosks.buttonLimit", { max: KIOSK_LIMITS.buttons })}
        </p>
      </section>
    </>
  );
}

function DecisionEditor({
  decision,
  kit,
  onChange,
}: {
  decision: KioskElementOf<"decision">;
  kit: BuilderKit;
  onChange: (decision: KioskElement) => void;
}) {
  const t = useUiTranslations();
  const { branches } = decision;
  return (
    <section aria-label={t("kiosks.branches")} className="space-y-3">
      <h4 className="font-semibold text-md text-text">{t("kiosks.branches")}</h4>
      <p className="text-sm text-text-muted">{t("kiosks.branchesHint")}</p>
      {branches.map((branch, index) => (
        <Part
          key={branch.id}
          title={branch.label || t("kiosks.unnamed")}
          position={{ index, count: branches.length }}
          onMove={(to) => onChange({ ...decision, branches: moved(branches, index, to) })}
          onRemove={() => onChange({ ...decision, branches: without(branches, branch.id) })}
        >
          <Labeled label={t("kiosks.branchLabel")}>
            <input
              className={controlClass}
              maxLength={80}
              value={branch.label}
              onChange={(event) =>
                onChange({
                  ...decision,
                  branches: replaced(branches, { ...branch, label: event.target.value }),
                })
              }
            />
          </Labeled>
          <Conditions
            module=""
            fields={kit.references}
            criteria={branch.criteria as never}
            kit={kit}
            onChange={(criteria) =>
              onChange({
                ...decision,
                branches: replaced(branches, { ...branch, criteria: criteria as never }),
              })
            }
          />
        </Part>
      ))}
      <Button
        variant="secondary"
        size="sm"
        isDisabled={branches.length >= KIOSK_LIMITS.branches}
        onPress={() =>
          onChange({
            ...decision,
            branches: [
              ...branches,
              {
                id: nextId(kit.definition, "branch"),
                label: t("kiosks.newBranch"),
                criteria: null,
                next: null,
              },
            ],
          })
        }
      >
        {t("kiosks.addBranch")}
      </Button>
    </section>
  );
}

function LoopEditor({
  loop,
  kit,
  onChange,
}: {
  loop: KioskElementOf<"loop">;
  kit: BuilderKit;
  onChange: (loop: KioskElement) => void;
}) {
  const t = useUiTranslations();
  const { times } = loop;
  const lists = kit.definition.elements.flatMap((element) =>
    element.kind === "screen" ? element.items.filter(({ kind }) => kind === "records") : [],
  );
  const numbers = {
    ...kit,
    references: kit.references.filter(({ dataType }) => dataType === "integer"),
  };
  return (
    <section aria-label={t("kiosks.times")} className="space-y-3">
      <Choice
        label={t("kiosks.times")}
        value={times.kind}
        options={(["fixed", "value", "records"] as const).map((id) => ({
          id,
          label: t(`kiosks.timesOf.${id}`),
        }))}
        onChange={(kind) =>
          onChange({
            ...loop,
            times:
              kind === "fixed"
                ? { kind, count: 2 }
                : kind === "value"
                  ? { kind, ref: "" }
                  : { kind, item: lists[0]?.id ?? "records1" },
          })
        }
      />
      {times.kind === "fixed" && (
        <WholeNumber
          label={t("kiosks.count")}
          min={2}
          value={times.count}
          onChange={(count) =>
            onChange({
              ...loop,
              times: { kind: "fixed", count: Math.min(100, Math.max(2, count ?? 2)) },
            })
          }
        />
      )}
      {times.kind === "value" && (
        <ReferenceChoice
          label={t("kiosks.countFrom")}
          value={times.ref}
          kit={numbers}
          onChange={(ref) => onChange({ ...loop, times: { kind: "value", ref } })}
        />
      )}
      {times.kind === "records" && (
        <Choice
          label={t("kiosks.item.records")}
          value={lists.some(({ id }) => id === times.item) ? times.item : ""}
          options={[
            { id: "", label: t("criteria.selectValue") },
            ...lists.map((item) => ({ id: item.id, label: "label" in item ? item.label : "" })),
          ]}
          onChange={(item) => item && onChange({ ...loop, times: { kind: "records", item } })}
        />
      )}
      <p className="text-sm text-text-muted">
        {t("kiosks.loopHint", { nesting: KIOSK_LIMITS.nesting, rounds: KIOSK_LIMITS.rounds })}
      </p>
    </section>
  );
}

/** Everything about one element, and where each of its lines leads. */
export function ElementPanel({
  element,
  kit,
  isStart,
  onChange,
  onStart,
  onRemove,
}: {
  element: KioskElement;
  kit: BuilderKit;
  isStart: boolean;
  onChange: (element: KioskElement) => void;
  onStart: () => void;
  onRemove: () => void;
}) {
  const t = useUiTranslations();
  const outletLabel = useOutletLabel();
  return (
    <div className="space-y-5">
      <h3 className="font-semibold text-lg text-text">{t(`kiosks.kind.${element.kind}`)}</h3>
      <Labeled label={t("kiosks.elementName")}>
        <input
          className={controlClass}
          maxLength={80}
          value={element.name}
          onChange={(event) => onChange({ ...element, name: event.target.value })}
        />
      </Labeled>
      {element.kind === "screen" && <ScreenEditor screen={element} kit={kit} onChange={onChange} />}
      {element.kind === "decision" && (
        <DecisionEditor decision={element} kit={kit} onChange={onChange} />
      )}
      {element.kind === "loop" && <LoopEditor loop={element} kit={kit} onChange={onChange} />}
      {element.kind === "action" && (
        <ActionEditor element={element} kit={kit} onChange={onChange} />
      )}
      <section aria-label={t("kiosks.leads")} className="space-y-3">
        <h4 className="font-semibold text-md text-text">{t("kiosks.leads")}</h4>
        {outletsOf(element).map((outlet) => (
          <Choice
            key={outlet.id}
            label={outletLabel(element, outlet)}
            value={outlet.to ?? ""}
            options={[
              { id: "", label: t("kiosks.endsKiosk") },
              ...kit.definition.elements
                .filter(({ id }) => id !== element.id)
                .map(({ id, name }) => ({ id, label: name || t("kiosks.unnamed") })),
            ]}
            onChange={(to) => onChange(withOutlet(element, outlet.id, to || null))}
          />
        ))}
      </section>
      <div className="flex gap-2">
        {!isStart && (
          <Button variant="secondary" size="sm" onPress={onStart}>
            {t("kiosks.makeStart")}
          </Button>
        )}
        <Button variant="danger" size="sm" onPress={onRemove}>
          {t("common.actions.delete")}
        </Button>
      </div>
    </div>
  );
}
