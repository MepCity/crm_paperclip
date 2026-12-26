"use client";

import { MAX_OPTION_LENGTH, PICKLIST_COLORS } from "@crm/core/customization/field-types";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { picklistColor } from "@/components/records/picklist-color";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  type BulkOptionsResult,
  type DraftOption,
  hasMultipleLines,
  mergeBulkOptions,
  newOption,
} from "./field-draft";

const button = "rounded-md border border-border px-3 py-1 text-sm hover:bg-surface-muted";
const icon = "rounded p-1 text-text-muted hover:bg-surface-muted disabled:opacity-30";

type ColorChoice = { value: string; label: string };

interface OptionRowProps {
  option: DraftOption;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  t: (key: MessageKey, values?: MessageValues) => string;
  colorOptions: readonly ColorChoice[];
  onLabelChange: (key: string, label: string) => void;
  onColorChange: (key: string, value: string) => void;
  onMove: (key: string, delta: -1 | 1) => void;
  onRemove: (key: string) => void;
  onEnter: (key: string) => void;
  onPasteLines: (key: string, text: string) => void;
  registerInput: (key: string, node: HTMLInputElement | null) => void;
}

const OptionRow = memo(function OptionRow({
  option,
  index,
  isFirst,
  isLast,
  t,
  colorOptions,
  onLabelChange,
  onColorChange,
  onMove,
  onRemove,
  onEnter,
  onPasteLines,
  registerInput,
}: OptionRowProps) {
  const optionLabel = t("settings.fieldEditor.option", { number: index + 1 });
  const name = option.label || optionLabel;
  return (
    <li className="flex items-center gap-1">
      <input
        ref={(node) => registerInput(option.key, node)}
        aria-label={optionLabel}
        value={option.label}
        maxLength={MAX_OPTION_LENGTH}
        onChange={(event) => onLabelChange(option.key, event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onEnter(option.key);
          }
        }}
        onPaste={(event) => {
          const pasted = event.clipboardData?.getData("text") ?? "";
          if (hasMultipleLines(pasted)) {
            event.preventDefault();
            onPasteLines(option.key, pasted);
          }
        }}
        className="flex-1 rounded-md border border-border bg-surface px-2 py-1 text-sm"
      />
      <span
        aria-hidden="true"
        className="size-3 rounded-full border border-border"
        style={{ backgroundColor: picklistColor(option.color) }}
      />
      <select
        aria-label={t("settings.fieldEditor.colorOf", { name })}
        value={option.color ?? ""}
        onChange={(event) => onColorChange(option.key, event.target.value)}
        className="rounded-md border border-border bg-surface px-1 py-1 text-sm"
      >
        {colorOptions.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={icon}
        disabled={isFirst}
        aria-label={t("settings.fieldEditor.moveUp", { name })}
        onClick={() => onMove(option.key, -1)}
      >
        <ArrowUp className="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={icon}
        disabled={isLast}
        aria-label={t("settings.fieldEditor.moveDown", { name })}
        onClick={() => onMove(option.key, 1)}
      >
        <ArrowDown className="size-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={icon}
        aria-label={t("settings.fieldEditor.remove", { name })}
        onClick={() => onRemove(option.key)}
      >
        <Trash2 className="size-4" aria-hidden="true" />
      </button>
    </li>
  );
});

function BulkAddDialog({
  title,
  helpText,
  onSubmit,
  onClose,
}: {
  title: string;
  helpText: string;
  onSubmit: (lines: string) => BulkOptionsResult;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const titleId = useId();
  const [lines, setLines] = useState("");
  const [error, setError] = useState<string | null>(null);

  const apply = () => {
    const result = onSubmit(lines);
    if (!result.ok) {
      setError(t(result.error.key, result.error.values));
      return;
    }
    onClose();
  };

  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "28rem", maxWidth: "100vw" }}
      aria-labelledby={titleId}
    >
      <div className="flex flex-col">
        <h2 id={titleId} className="px-5 pt-5 pb-3 text-base font-semibold text-text">
          {title}
        </h2>
        <div className="flex flex-col gap-2 px-5 pb-4">
          <label className="block text-sm text-text">
            <span className="block text-text-muted">{helpText}</span>
            <textarea
              // biome-ignore lint/a11y/noAutofocus: moves focus into the newly opened dialog
              autoFocus
              rows={6}
              value={lines}
              onChange={(event) => {
                setLines(event.target.value);
                if (error) setError(null);
              }}
              className="mt-1.5 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm"
            />
          </label>
          {error ? (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-5 py-4">
          <button type="button" className={button} onClick={onClose}>
            {t("common.actions.cancel")}
          </button>
          <button
            type="button"
            disabled={!lines.trim()}
            onClick={apply}
            className="rounded-md bg-primary px-4 py-1 text-sm font-semibold text-primary-text disabled:opacity-60"
          >
            {t("common.actions.add")}
          </button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

function bulkNotice(
  t: (key: MessageKey, values?: MessageValues) => string,
  added: number,
  skipped: number,
): string {
  if (added > 0 && skipped > 0)
    return t("settings.fieldEditor.bulkAddedSkipped", { count: added, skipped });
  if (skipped > 0) return t("settings.fieldEditor.bulkAllSkipped", { skipped });
  if (added > 0) return t("settings.fieldEditor.bulkAdded", { count: added });
  return "";
}

/** The options of a pick list: their names, colors and order. */
export function OptionsEditor({
  options,
  onChange,
  text,
  maxOptions,
}: {
  options: readonly DraftOption[];
  onChange: (options: DraftOption[]) => void;
  text: (key: string, values?: Record<string, string | number>) => string;
  /** Maximum number of options allowed (for example on radio fields). */
  maxOptions?: number;
}) {
  const t = useUiTranslations();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bulkTriggerRef = useRef<HTMLButtonElement>(null);
  const wasBulkOpenRef = useRef(false);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocusRef = useRef<string | null>(null);
  const latestRef = useRef({ options, onChange, maxOptions, t });

  useLayoutEffect(() => {
    latestRef.current = { options, onChange, maxOptions, t };
  });

  useEffect(() => {
    if (wasBulkOpenRef.current && !bulkOpen) {
      bulkTriggerRef.current?.focus();
    }
    wasBulkOpenRef.current = bulkOpen;
  }, [bulkOpen]);

  useEffect(() => {
    const key = pendingFocusRef.current;
    if (!key) return;
    const node = inputRefs.current.get(key);
    if (node) {
      node.focus();
      pendingFocusRef.current = null;
    }
  });

  const registerInput = useCallback((key: string, node: HTMLInputElement | null) => {
    if (node) inputRefs.current.set(key, node);
    else inputRefs.current.delete(key);
  }, []);

  const handleLabelChange = useCallback((key: string, label: string) => {
    const { options: current, onChange: emit } = latestRef.current;
    setNotice("");
    setError(null);
    emit(current.map((option) => (option.key === key ? { ...option, label } : option)));
  }, []);

  const handleColorChange = useCallback((key: string, value: string) => {
    const { options: current, onChange: emit } = latestRef.current;
    const color = PICKLIST_COLORS.find((entry) => entry === value);
    setNotice("");
    setError(null);
    emit(current.map((option) => (option.key === key ? { ...option, color } : option)));
  }, []);

  const handleMove = useCallback((key: string, delta: -1 | 1) => {
    const { options: current, onChange: emit } = latestRef.current;
    const from = current.findIndex((option) => option.key === key);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= current.length) return;
    const next = [...current];
    next.splice(to, 0, ...next.splice(from, 1));
    setNotice("");
    setError(null);
    emit(next);
  }, []);

  const handleRemove = useCallback((key: string) => {
    const { options: current, onChange: emit } = latestRef.current;
    setNotice("");
    setError(null);
    emit(current.filter((option) => option.key !== key));
  }, []);

  const handleEnter = useCallback((key: string) => {
    const { options: current, onChange: emit, maxOptions: limit, t: translate } = latestRef.current;
    const index = current.findIndex((option) => option.key === key);
    if (index < 0) return;
    if (limit !== undefined && current.length >= limit) {
      setNotice("");
      setError(translate("settings.fieldEditor.errors.radioLimit", { max: limit }));
      return;
    }
    const added = newOption();
    const next = [...current];
    next.splice(index + 1, 0, added);
    pendingFocusRef.current = added.key;
    setNotice("");
    setError(null);
    emit(next);
  }, []);

  const handlePasteLines = useCallback((key: string, pasted: string) => {
    const { options: current, onChange: emit, maxOptions: limit, t: translate } = latestRef.current;
    const index = current.findIndex((option) => option.key === key);
    if (index < 0) return;
    const result = mergeBulkOptions(current, pasted, { insertAt: index, maxOptions: limit });
    if (!result.ok) {
      setNotice("");
      setError(translate(result.error.key, result.error.values));
      return;
    }
    setError(null);
    setNotice(bulkNotice(translate, result.added, result.skipped));
    if (result.added > 0) {
      pendingFocusRef.current = result.lastAddedKey ?? null;
      emit(result.options);
    }
  }, []);

  const handleBulkSubmit = useCallback((lines: string): BulkOptionsResult => {
    const { options: current, onChange: emit, maxOptions: limit, t: translate } = latestRef.current;
    const result = mergeBulkOptions(current, lines, { maxOptions: limit });
    if (!result.ok) return result;
    setError(null);
    setNotice(bulkNotice(translate, result.added, result.skipped));
    if (result.added > 0) emit(result.options);
    return result;
  }, []);

  const colorLabelsKey = [
    text("colors.none"),
    ...PICKLIST_COLORS.map((color) => text(`colors.${color}`)),
  ].join("\0");
  const colorOptions = useMemo<readonly ColorChoice[]>(() => {
    const [none = "", ...labels] = colorLabelsKey.split("\0");
    return [
      { value: "", label: none },
      ...PICKLIST_COLORS.map((color, index) => ({ value: color, label: labels[index] ?? color })),
    ];
  }, [colorLabelsKey]);

  return (
    <fieldset className="rounded-md border border-border p-3">
      <legend className="px-1 text-sm text-text">{text("options")}</legend>
      <ol className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
        {options.map((option, index) => (
          <OptionRow
            key={option.key}
            option={option}
            index={index}
            isFirst={index === 0}
            isLast={index === options.length - 1}
            t={t}
            colorOptions={colorOptions}
            onLabelChange={handleLabelChange}
            onColorChange={handleColorChange}
            onMove={handleMove}
            onRemove={handleRemove}
            onEnter={handleEnter}
            onPasteLines={handlePasteLines}
            registerInput={registerInput}
          />
        ))}
      </ol>
      {notice ? (
        <p role="status" className="mt-2 text-sm text-text-muted">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-error">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`flex items-center gap-1 ${button}`}
          onClick={() => {
            setNotice("");
            setError(null);
            onChange([...options, newOption()]);
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          {text("addOption")}
        </button>
        <button
          ref={bulkTriggerRef}
          type="button"
          className="cursor-pointer text-sm text-primary hover:underline"
          onClick={() => {
            setNotice("");
            setError(null);
            setBulkOpen(true);
          }}
        >
          {text("bulkAdd")}
        </button>
        <button
          type="button"
          className={button}
          onClick={() => {
            setNotice("");
            setError(null);
            onChange([...options].sort((a, b) => a.label.localeCompare(b.label, "tr")));
          }}
        >
          {text("sortOptions")}
        </button>
      </div>
      {bulkOpen ? (
        <BulkAddDialog
          title={text("bulkAdd")}
          helpText={text("bulkAddHelp")}
          onSubmit={handleBulkSubmit}
          onClose={() => setBulkOpen(false)}
        />
      ) : null}
    </fieldset>
  );
}
