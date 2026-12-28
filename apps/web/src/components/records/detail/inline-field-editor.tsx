"use client";

import type { FieldDefinition, FieldValue, RecordInput } from "@crm/core/records";
import { useEffect, useId, useRef, useState } from "react";
import type { EditorSave } from "@/components/records/conflict/use-record-conflict";
import { Icons } from "@/components/ui/icon";
import { useFormat } from "@/lib/format-context";
import { activeCurrencies } from "@/lib/records/record-format";
import { FieldInput, type OwnerOption } from "../form/field-input";
import { formPayload } from "../form/form-model";
import { fieldConflict, fieldConflictSummary, formSaveFieldErrors } from "../form/form-save-error";
import { validateRecordForm } from "../form/form-validation";
import { OwnerThresholdNotice } from "../form/owner-threshold-notice";
import { useDayOnly } from "./all-day-context";
import { useInlineEdit } from "./inline-edit-context";
import "@/components/parts.css";
import { useValidationTexts } from "@/components/records/form/use-validation-texts";
import { useUiTranslations } from "@/i18n/client-provider";

export interface InlineFieldEditorProps {
  field: FieldDefinition;
  value: FieldValue;
  /** The record projection, which can still hold the mask of a revealed value. */
  seenValue?: FieldValue;
  users?: readonly OwnerOption[];
  onSave: (input: RecordInput, seen: RecordInput) => EditorSave;
  onCancel: () => void;
  onComplete: () => void;
  initialError?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  lookupOwnerNames?: Readonly<Record<string, string>>;
  /**
   * The editor of a sheet cell: without buttons, it saves on Enter or Tab, on a click elsewhere and
   * as soon as a choice is made. Escape leaves the stored value.
   */
  quiet?: boolean;
}

/** One choice is the whole answer; every other control is filled in step by step. */
const CHOSEN_AT_ONCE = ["picklist", "ownerlookup", "boolean"];

export function InlineFieldEditor({
  field,
  value,
  seenValue = value,
  users,
  onSave,
  onCancel,
  onComplete,
  initialError,
  disabled,
  autoFocus = true,
  lookupOwnerNames,
  quiet = false,
}: InlineFieldEditorProps) {
  const t = useUiTranslations();
  const opensMenu = field.dataType === "picklist" && !field.radio;
  const format = useFormat();
  const validationTexts = useValidationTexts();
  const inline = useInlineEdit();
  const effectiveOwnerNames =
    lookupOwnerNames ??
    inline?.ownerNames ??
    (users ? Object.fromEntries(users.map((u) => [u.id, u.name])) : undefined);
  const [baseline] = useState(value);
  const [projected] = useState(seenValue);
  const [draft, setDraft] = useState(value);
  const [clearedLookup, setClearedLookup] = useState(false);
  const dateOnly = useDayOnly(field);
  const [error, setError] = useState(initialError);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const restoreFocus = useRef(false);
  const mounted = useRef(true);
  const root = useRef<HTMLDivElement>(null);
  const exitSave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveLatest = useRef<() => Promise<void>>(async () => {});
  const cancelLatest = useRef<() => void>(() => {});
  const controlId = useId();
  const busy = saving || disabled;
  const unfinishedLookup = quiet && field.dataType === "lookup" && typeof draft === "string";
  cancelLatest.current = () => {
    if (!busy) onCancel();
  };
  useEffect(() => {
    mounted.current = true;
    if (autoFocus && !opensMenu && field.dataType !== "ownerlookup") {
      root.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    }
    // Overlay Escape can stop propagation before React's portal capture handler.
    // Observe only this input and the dialog referenced by its trigger.
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !(event.target instanceof Node)) return;
      const dialogId = root.current
        ?.querySelector("[aria-controls]")
        ?.getAttribute("aria-controls");
      const dialog = dialogId ? document.getElementById(dialogId) : null;
      if (!root.current?.contains(event.target) && !dialog?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      cancelLatest.current();
    };
    document.addEventListener("keydown", handleEscape, true);
    return () => {
      document.removeEventListener("keydown", handleEscape, true);
      mounted.current = false;
    };
  }, [field.dataType, opensMenu, autoFocus]);

  useEffect(() => {
    if (busy || !restoreFocus.current) return;
    restoreFocus.current = false;
    root.current?.querySelector<HTMLElement>("input, textarea, button")?.focus();
  }, [busy]);

  async function save(next = draft) {
    if (inFlight.current || disabled) return;
    clearTimeout(exitSave.current);
    const values = { [field.apiName]: next };
    const input = formPayload([field], values, { [field.apiName]: baseline });
    if (Object.keys(input).length === 0) {
      onComplete();
      return;
    }
    const message = validateRecordForm([field], values, (item) => item.label, validationTexts)[
      field.apiName
    ];
    if (message) {
      setError(message);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const saved = await onSave(input, { [field.apiName]: projected });
      if (saved === false) restoreFocus.current = true;
      else if (mounted.current) onComplete();
    } catch (failure) {
      if (mounted.current) {
        const duplicate = fieldConflict(failure);
        if (duplicate) restoreFocus.current = true;
        setError(
          fieldConflictSummary(
            duplicate,
            duplicate?.field === field.apiName ? field.label : undefined,
            t("serverErrors.messages.uniqueValue"),
          ) ||
            formSaveFieldErrors(failure)?.[field.apiName] ||
            (failure instanceof Error ? failure.message : t("common.errorShort")),
        );
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  saveLatest.current = save;

  // The controls open their lists outside the cell, but React still reports what happens there.
  const pressedInside = useRef(false);
  const focusInside = useRef(false);
  useEffect(() => {
    if (!quiet) return;
    const onPress = () => {
      pressedInside.current = false;
      clearTimeout(exitSave.current);
      exitSave.current = setTimeout(() => {
        if (mounted.current && !pressedInside.current) void saveLatest.current();
      }, 0);
    };
    document.addEventListener("pointerdown", onPress, true);
    return () => {
      clearTimeout(exitSave.current);
      document.removeEventListener("pointerdown", onPress, true);
    };
  }, [quiet]);

  return (
    <div
      ref={root}
      className="detail-inline-editor"
      data-quiet={quiet || undefined}
      aria-busy={busy || undefined}
      onPointerDownCapture={() => {
        pressedInside.current = true;
      }}
      onFocusCapture={() => {
        focusInside.current = true;
      }}
      onBlurCapture={(event) => {
        if (
          (!unfinishedLookup && !clearedLookup) ||
          busy ||
          inFlight.current ||
          root.current?.contains(event.relatedTarget)
        )
          return;
        focusInside.current = false;
        clearTimeout(exitSave.current);
        // A focus event in a child portal still bubbles here before the cell can save.
        exitSave.current = setTimeout(() => {
          if (mounted.current && !focusInside.current) void saveLatest.current();
        }, 0);
      }}
      onKeyDownCapture={(event) => {
        if (quiet && event.key === "Tab" && root.current?.contains(event.target as Node)) {
          event.preventDefault();
          if (clearedLookup && event.target instanceof HTMLElement) event.target.blur();
          else void saveLatest.current();
          return;
        }
        if (
          event.key === "Enter" &&
          event.target instanceof HTMLInputElement &&
          root.current?.contains(event.target) &&
          // An open lookup list takes Enter to pick its highlighted record.
          !event.target.hasAttribute("aria-activedescendant") &&
          field.dataType !== "ownerlookup" &&
          !opensMenu
        ) {
          event.preventDefault();
          event.target.blur();
          if (unfinishedLookup || clearedLookup) return;
          setTimeout(() => {
            if (mounted.current) void saveLatest.current();
          }, 0);
        }
      }}
    >
      <div className="detail-inline-control">
        <FieldInput
          id={controlId}
          field={activeCurrencies(inline?.offered?.(field) ?? field, format, value)}
          value={draft}
          onChange={(next) => {
            setDraft(next);
            setError(undefined);
            if (!quiet) return;
            if (field.dataType === "lookup") {
              setClearedLookup(next === null);
              if (next && typeof next === "object" && "module" in next && "id" in next)
                void save(next);
            } else if (CHOSEN_AT_ONCE.includes(field.dataType) && next !== null) {
              setTimeout(() => {
                if (mounted.current) void saveLatest.current();
              }, 0);
            }
          }}
          users={users}
          hideLabel
          inline={opensMenu}
          defaultOpen={opensMenu}
          errorMessage={error}
          disabled={busy}
          dateOnly={dateOnly}
          lookupOwnerNames={effectiveOwnerNames}
          autoHighlightEmptyLookup={!clearedLookup}
        />
        {field.dataType === "ownerlookup" && inline?.module && (
          <OwnerThresholdNotice
            module={inline.module}
            recordId={inline.recordId}
            ownerId={typeof draft === "string" ? draft : null}
            currentOwnerId={typeof value === "string" ? value : null}
            users={users}
          />
        )}
      </div>
      {quiet ? null : (
        <div className="detail-inline-actions">
          <button
            type="button"
            className="detail-inline-save"
            aria-label={t("common.actions.save")}
            disabled={busy}
            onClick={() => void save()}
          >
            <Icons.inlineCheck aria-hidden />
          </button>
          <button
            type="button"
            className="detail-inline-cancel"
            aria-label={t("common.actions.cancel")}
            disabled={busy}
            onClick={onCancel}
          >
            <svg viewBox="0 0 12 12" aria-hidden>
              <path d="m2 2 8 8M10 2l-8 8" fill="none" stroke="currentColor" strokeWidth="1" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
