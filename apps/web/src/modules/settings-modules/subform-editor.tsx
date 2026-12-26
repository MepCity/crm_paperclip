"use client";

import {
  MAX_FIXED_ROWS,
  MAX_SUBFORM_COLUMNS,
  SUBFORM_TITLE_TYPES,
  type SubformFormat,
} from "@crm/core/records";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { useOpenModules } from "@/lib/made-modules-context";
import {
  type ColumnDraft,
  columnField,
  columnsOf,
  FIELD_KINDS,
  type FieldDraft,
  type FieldKind,
  newColumn,
  newOption,
  type SubformDraft,
  settingsOf,
  withKind,
} from "./field-draft";
import { SETTINGS_MODULES } from "./fields-model";
import { FormulaEditor } from "./formula-editor";
import { MaxFilesSelect } from "./max-files-select";
import { OptionsEditor } from "./options-editor";

const input = "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm";
const button =
  "flex items-center gap-1 rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted disabled:opacity-30";
const icon = "rounded p-1 text-text-muted hover:bg-surface-muted disabled:opacity-30";
const NO_COLUMN: readonly FieldKind[] = [
  "address",
  "radio",
  "multiselectlookup",
  "autonumber",
  "rollup",
  "subform",
  "imageupload",
];
const COLUMN_KINDS = FIELD_KINDS.filter((kind) => !NO_COLUMN.includes(kind));
const moved = <T,>(list: readonly T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** The part of the field dialog that lays out a subform. */
export function SubformEditor({
  module,
  draft,
  existing,
  onChange,
  text,
}: {
  module: string;
  draft: SubformDraft;
  /** The type of a stored subform and of its columns stays as it is. */
  existing: boolean;
  onChange: (draft: SubformDraft) => void;
  text: (key: string, values?: Record<string, string | number>) => string;
}) {
  const copy = useSettingsLabel();
  const own = useOpenModules(Object.values(SETTINGS_MODULES));
  const [open, setOpen] = useState(() => (existing ? "" : (draft.columns[0]?.key ?? "")));
  const set = (change: Partial<SubformDraft>) => onChange({ ...draft, ...change });
  const fixed = draft.type === "fixed";
  const names = columnsOf(draft);
  const labelOf = (column: ColumnDraft, index: number) =>
    column.draft.label.trim() || text("subformColumn", { number: index + 1 });
  const write = (key: string, change: Partial<ColumnDraft>) =>
    set({
      columns: draft.columns.map((column) =>
        column.key === key ? { ...column, ...change } : column,
      ),
    });
  const setType = (type: SubformFormat["type"]) => {
    const [first, ...rest] = draft.columns;
    if (type === "standard")
      return set({
        ...{ type, rows: [] },
        columns: draft.columns.map((column) => ({ ...column, given: false })),
      });
    // The rows of a fixed subform need a pick list to be told apart by.
    const list = first?.draft.kind === "picklist" ? first : newColumn(undefined, true);
    const left = first === list ? rest : draft.columns;
    set({
      ...{ type, bulkAdd: "" },
      columns: [
        { ...list, given: true, draft: withKind(list.draft, "picklist") },
        ...(left.length ? left : [newColumn()]),
      ],
      rows: [{ id: crypto.randomUUID(), values: {} }],
    });
    setOpen(list.key);
  };
  const remove = (key: string) =>
    set({
      columns: draft.columns.filter((column) => column.key !== key),
      ...(draft.bulkAdd === key ? { bulkAdd: "" } : {}),
      ...(draft.title === key ? { title: "" } : {}),
    });

  const choice = (name: "bulkAdd" | "title", fits: (column: ColumnDraft) => boolean) => (
    <label className="block text-sm text-text">
      {text(`subform_${name}`)}
      <select
        value={draft[name]}
        onChange={(event) => set({ [name]: event.target.value })}
        className={input}
      >
        <option value="">{text(`subform_${name}None`)}</option>
        {draft.columns.map((column, index) =>
          fits(column) ? (
            <option key={column.key} value={column.key}>
              {labelOf(column, index)}
            </option>
          ) : null,
        )}
      </select>
    </label>
  );

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="text-sm text-text">
        <legend>{text("subformType")}</legend>
        {(["standard", "fixed"] as const).map((type) => (
          <label key={type} className="mt-1 flex items-center gap-2">
            <input
              type="radio"
              name="subform-type"
              checked={draft.type === type}
              disabled={existing}
              onChange={() => setType(type)}
            />
            {text(`subformTypes.${type}`)}
          </label>
        ))}
      </fieldset>

      <fieldset className="rounded-md border border-border p-3">
        <legend className="px-1 text-sm text-text">{text("subformColumnsTitle")}</legend>
        <ol className="flex flex-col gap-2">
          {draft.columns.map((column, index) => {
            const name = labelOf(column, index);
            const shown = open === column.key;
            return (
              <li key={column.key} className="rounded-md border border-border">
                <div className="flex items-center gap-1 px-2 py-1">
                  <button
                    type="button"
                    aria-expanded={shown}
                    className="flex flex-1 items-center gap-2 text-start text-sm text-text"
                    onClick={() => setOpen(shown ? "" : column.key)}
                  >
                    {shown ? (
                      <ChevronDown className="size-4" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-4" aria-hidden="true" />
                    )}
                    {name}
                    <span className="text-text-muted">{text(`kinds.${column.draft.kind}`)}</span>
                  </button>
                  <button
                    type="button"
                    className={icon}
                    disabled={index === 0}
                    aria-label={text("moveUp", { name })}
                    onClick={() => set({ columns: moved(draft.columns, index, index - 1) })}
                  >
                    <ArrowUp className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={icon}
                    disabled={index === draft.columns.length - 1}
                    aria-label={text("moveDown", { name })}
                    onClick={() => set({ columns: moved(draft.columns, index, index + 1) })}
                  >
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={icon}
                    disabled={draft.columns.length === 1}
                    aria-label={text("remove", { name })}
                    onClick={() => remove(column.key)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </div>
                {shown ? (
                  <ColumnEditor
                    module={module}
                    name={name}
                    column={column}
                    fixed={fixed}
                    fields={names.filter((_, other) => other !== index).map(columnField)}
                    onChange={(change) => write(column.key, change)}
                    text={text}
                    modules={Object.entries(SETTINGS_MODULES)
                      .filter(([, value]) => own.includes(value))
                      .map(([label, value]) => ({ value, label: copy(label) }))}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
        <button
          type="button"
          className={`mt-2 ${button}`}
          disabled={draft.columns.length >= MAX_SUBFORM_COLUMNS}
          onClick={() => {
            const added = newColumn();
            set({ columns: [...draft.columns, added] });
            setOpen(added.key);
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          {text("subformAddColumn")}
        </button>
      </fieldset>

      {fixed ? (
        <FixedRows draft={draft} onChange={set} text={text} labelOf={labelOf} />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm text-text">
            {text("subformMaxRows")}
            <input
              value={draft.maxRows}
              maxLength={3}
              inputMode="numeric"
              onChange={(event) => set({ maxRows: event.target.value })}
              className={input}
            />
          </label>
          {choice("bulkAdd", (column) => column.draft.kind === "lookup")}
          <label className="flex items-center gap-2 text-sm text-text">
            <input
              type="checkbox"
              checked={draft.reorder}
              onChange={(event) => set({ reorder: event.target.checked })}
            />
            {text("subformReorder")}
          </label>
        </div>
      )}
      {choice("title", (column) => SUBFORM_TITLE_TYPES.has(column.draft.kind))}
    </div>
  );
}

function ColumnEditor({
  module,
  name,
  column: { draft, given },
  fixed,
  fields,
  modules,
  onChange,
  text,
}: {
  module: string;
  name: string;
  column: ColumnDraft;
  fixed: boolean;
  fields: Parameters<typeof FormulaEditor>[0]["fields"];
  modules: readonly { value: string; label: string }[];
  onChange: (change: Partial<ColumnDraft>) => void;
  text: (key: string, values?: Record<string, string | number>) => string;
}) {
  const settings = settingsOf(draft.kind);
  const stored = Boolean(draft.field);
  const set = (change: Partial<FieldDraft>) => onChange({ draft: { ...draft, ...change } });
  const entry = (name: "label" | "tooltip" | "maxLength" | "decimals", limit: number) => (
    <label className="block text-sm text-text">
      {text(name)}
      <input
        value={draft[name]}
        maxLength={limit}
        inputMode={name === "maxLength" || name === "decimals" ? "numeric" : undefined}
        onChange={(event) => set({ [name]: event.target.value })}
        className={input}
      />
    </label>
  );
  return (
    <fieldset aria-label={name} className="flex min-w-0 flex-col gap-3 border-t border-border p-3">
      <div className="grid grid-cols-2 gap-3">
        {entry("label", 100)}
        <label className="block text-sm text-text">
          {text("type")}
          <select
            value={draft.kind}
            disabled={stored || given}
            onChange={(event) =>
              onChange({ draft: withKind(draft, event.target.value as FieldKind) })
            }
            className={input}
          >
            {COLUMN_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {text(`kinds.${kind}`)}
              </option>
            ))}
          </select>
        </label>
        {settings.maxLength ? entry("maxLength", 5) : null}
        {settings.decimals ? entry("decimals", 1) : null}
        {settings.target ? (
          <label className="block text-sm text-text">
            {text("target")}
            <select
              value={draft.target}
              disabled={stored}
              onChange={(event) => set({ target: event.target.value })}
              className={input}
            >
              {modules.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <MaxFilesSelect draft={draft} onChange={set} text={text} />
        {entry("tooltip", 255)}
      </div>
      {fixed && draft.kind === "picklist" ? (
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="checkbox"
            checked={given}
            disabled={stored}
            onChange={(event) =>
              onChange({ given: event.target.checked, draft: { ...draft, required: false } })
            }
          />
          {text("subformGiven")}
        </label>
      ) : null}
      {settings.required && !given ? (
        <label className="flex items-center gap-2 text-sm text-text">
          <input
            type="checkbox"
            checked={draft.required}
            onChange={(event) => set({ required: event.target.checked })}
          />
          {text("required")}
        </label>
      ) : null}
      {settings.options ? (
        <OptionsEditor
          options={draft.options.length ? draft.options : [newOption()]}
          onChange={(options) => set({ options })}
          text={text}
        />
      ) : null}
      {settings.formula ? (
        <FormulaEditor
          inRow
          module={module}
          draft={draft}
          onChange={set}
          fields={fields}
          text={text}
          decimals={entry("decimals", 1)}
        />
      ) : null}
    </fieldset>
  );
}

function FixedRows({
  draft,
  onChange,
  text,
  labelOf,
}: {
  draft: SubformDraft;
  onChange: (change: Partial<SubformDraft>) => void;
  text: (key: string, values?: Record<string, string | number>) => string;
  labelOf: (column: ColumnDraft, index: number) => string;
}) {
  const given = draft.columns.flatMap((column, index) =>
    column.given ? [{ column, label: labelOf(column, index) }] : [],
  );
  return (
    <fieldset className="rounded-md border border-border p-3">
      <legend className="px-1 text-sm text-text">{text("subformRowsTitle")}</legend>
      <ol className="flex flex-col gap-1.5">
        {draft.rows.map((row, index) => (
          <li key={row.id} className="flex items-center gap-2">
            <span className="w-6 text-sm text-text-muted">{index + 1}</span>
            {given.map(({ column, label }) => (
              <select
                key={column.key}
                aria-label={text("subformRowValue", { field: label, number: index + 1 })}
                value={row.values[column.key] ?? ""}
                onChange={(event) =>
                  onChange({
                    rows: draft.rows.map((other) =>
                      other === row
                        ? { ...row, values: { ...row.values, [column.key]: event.target.value } }
                        : other,
                    ),
                  })
                }
                className="flex-1 rounded-md border border-border bg-surface px-2 py-1 text-sm"
              >
                <option value="">{text("formulaChoose")}</option>
                {column.draft.options
                  .filter((option) => option.label.trim())
                  .map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
              </select>
            ))}
            <button
              type="button"
              className={icon}
              disabled={draft.rows.length === 1}
              aria-label={text("subformRemoveRow", { number: index + 1 })}
              onClick={() => onChange({ rows: draft.rows.filter((other) => other !== row) })}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className={`mt-2 ${button}`}
        disabled={draft.rows.length >= MAX_FIXED_ROWS}
        onClick={() => onChange({ rows: [...draft.rows, { id: crypto.randomUUID(), values: {} }] })}
      >
        <Plus className="size-4" aria-hidden="true" />
        {text("subformAddRow")}
      </button>
    </fieldset>
  );
}
