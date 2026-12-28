"use client";

import { MAX_OPTION_LENGTH, PICKLIST_COLORS } from "@crm/core/customization/field-types";
import {
  COUNTRY_SET,
  MAX_SET_NAME,
  STATE_SET,
  valueLimit,
} from "@crm/core/customization/global-sets";
import type { GlobalSetDetails, ValueImpact } from "@crm/core/records/global-set-service";
import { containsText } from "@crm/core/text";
import { GripVertical, Maximize2, Minimize2, Plus, Settings, Trash2 } from "lucide-react";
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { picklistColor } from "@/components/records/picklist-color";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Menu, MenuButton, MenuItem, MenuTrigger } from "@/components/ui/menu";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { hasMultipleLines } from "../settings-modules/field-draft";
import { MoveButtons, moved, PipelineModal, useChange } from "../settings-pipelines/parts";
import { deleteGlobalSet, loadGlobalSet, loadValueImpact, saveGlobalSet } from "./actions";
import { isReplaced } from "./replaced";
import {
  addSetLabels,
  type DraftValue,
  draftOfSet,
  emptySet,
  inputOf,
  newValue,
  PREDEFINED_LISTS,
  removedValues,
  type SetDraft,
  setError,
  withoutValue,
  withRestored,
} from "./set-draft";
import { ValueReplacements } from "./value-replacements";

/** More rows than this are reached by searching. */
const SHOWN = 200;
type Panel = "unused" | "predefined" | "bulk";

function useText() {
  const t = useUiTranslations();
  return (key: string, values?: MessageValues) =>
    t(`settings.globalSets.${key}` as MessageKey, values);
}

/** Makes a set, or loads one and changes it. */
export function SetDialog({
  orgSlug,
  id: opened,
  title,
  onSaved,
  onClose,
}: {
  orgSlug: string;
  /** Absent for a new set. */
  id?: string;
  title: string;
  onSaved: () => void;
  onClose: () => void;
}) {
  const text = useText();
  const [id, setId] = useState(opened);
  const [set, setSet] = useState<GlobalSetDetails>();
  const [first, setFirst] = useState<SetDraft | null>(() =>
    opened ? null : emptySet([text("value", { number: 1 }), text("value", { number: 2 })]),
  );
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let current = true;
    const failed = (message?: string) => setFailure(message ?? "");
    loadGlobalSet(orgSlug, id).then(
      ({ data, error }) => {
        if (!current) return;
        if (!data) return failed(error);
        setSet(data);
        setFirst(draftOfSet(data));
      },
      () => current && failed(),
    );
    return () => {
      current = false;
    };
  }, [orgSlug, id]);

  if (!first)
    return (
      <PipelineModal
        title={title}
        busy={false}
        error={failure === null ? null : failure || text("errors.load")}
        canSave={false}
        saveLabel={text("save")}
        onSave={() => undefined}
        onClose={onClose}
      >
        {failure === null ? <p role="status">{text("loading")}</p> : null}
      </PipelineModal>
    );
  return (
    <SetEditor
      key={`${id} ${set?.revision}`}
      orgSlug={orgSlug}
      title={title}
      set={set}
      first={first}
      onSwitch={
        id === COUNTRY_SET || id === STATE_SET
          ? (next) => {
              setFirst(null);
              setId(next);
            }
          : undefined
      }
      onSaved={onSaved}
      onClose={onClose}
    />
  );
}

function SetEditor({
  orgSlug,
  title,
  set,
  first,
  onSwitch,
  onSaved,
  onClose,
}: {
  orgSlug: string;
  title: string;
  set: GlobalSetDetails | undefined;
  first: SetDraft;
  /** Between the countries and the states, which are one entry of the list. */
  onSwitch: ((id: string) => void) | undefined;
  onSaved: () => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const text = useText();
  const { busy, error, run, clear } = useChange();
  const [draft, setDraft] = useState(first);
  const [large, setLarge] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState("");
  const [valueError, setValueError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [impacts, setImpacts] = useState<ValueImpact[] | null>(null);
  const [replace, setReplace] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deletableSet = set && !set.ready ? set : null;

  const limit = valueLimit(set?.id);
  const change = (next: SetDraft) => {
    clear();
    setNotice("");
    setValueError(null);
    setDraft(next);
  };
  const edit = (next: Partial<SetDraft>) => change({ ...draft, ...next });
  const problem = setError(draft, limit);
  const dirty = JSON.stringify(inputOf(draft)) !== JSON.stringify(inputOf(first));

  async function save() {
    setChecked(true);
    if (problem) return;
    const done = await run(async () => {
      const removed = set?.usedIn.length ? removedValues(set, draft) : [];
      if (set && removed.length && !impacts) {
        const answer = await loadValueImpact(orgSlug, set.id, removed);
        if (!answer.data) return { status: "error", message: answer.error };
        const asking = answer.data.filter(({ records, uses }) => records || uses.length);
        if (asking.length) {
          setImpacts(asking);
          return { status: "idle" };
        }
      }
      const chosen = Object.fromEntries(Object.entries(replace).filter(([, value]) => value));
      const state = await saveGlobalSet(
        orgSlug,
        inputOf(draft, chosen),
        set && { id: set.id, revision: set.revision },
      );
      if (state.status !== "error") onSaved();
      return state;
    });
    return done;
  }

  if (impacts)
    return (
      <PipelineModal
        title={text("replaceTitle")}
        busy={busy}
        error={error}
        canSave={isReplaced(impacts, replace)}
        saveLabel={text("save")}
        onSave={() => void save()}
        onClose={() => {
          clear();
          setImpacts(null);
        }}
      >
        <ValueReplacements
          message={text("replaceMessage")}
          impacts={impacts}
          options={draft.values.map(({ value, label }) => ({
            id: value ?? label.trim(),
            label: label.trim(),
          }))}
          replace={replace}
          onChange={setReplace}
        />
      </PipelineModal>
    );

  const shownError = confirmDelete
    ? null
    : (error ?? (checked && problem ? t(problem.key, problem.values) : null));
  const add = (labels: readonly string[]): string | null => {
    const result = addSetLabels(draft, labels, { limit });
    if (!result.ok) return t(result.error.key, result.error.values);
    change(result.draft);
    setNotice(
      result.skipped
        ? text("skipped", { count: result.added, skipped: result.skipped })
        : text("added", { count: result.added }),
    );
    setPanel(null);
    return null;
  };
  const pasteAt = (insertAt: number, pasted: string): string | undefined => {
    const result = addSetLabels(draft, pasted.split(/\r\n|\r|\n/), { insertAt, limit });
    if (!result.ok) {
      setNotice("");
      setValueError(t(result.error.key, result.error.values));
      return undefined;
    }
    change(result.draft);
    setNotice(
      result.skipped
        ? text("skipped", { count: result.added, skipped: result.skipped })
        : text("added", { count: result.added }),
    );
    return result.lastAddedKey;
  };

  return (
    <PipelineModal
      wide={large}
      title={title}
      busy={busy}
      error={shownError}
      canSave={dirty || !set}
      saveLabel={text("save")}
      onSave={() => void save()}
      onClose={onClose}
    >
      {onSwitch ? (
        <label className="block text-sm text-text">
          {text("which")}
          <select
            className={`mt-1 w-full ${controlClass}`}
            value={set?.id}
            disabled={dirty}
            onChange={(event) => onSwitch(event.target.value)}
          >
            <option value={COUNTRY_SET}>{text("countries")}</option>
            <option value={STATE_SET}>{text("states")}</option>
          </select>
        </label>
      ) : (
        <label className="block text-sm text-text">
          {text("name")} <span className="text-danger">*</span>
          <input
            className={`mt-1 w-full ${controlClass}`}
            value={draft.name}
            maxLength={MAX_SET_NAME}
            aria-required="true"
            onChange={(event) => edit({ name: event.target.value })}
          />
        </label>
      )}
      <label className="block text-sm text-text">
        {text("description")}
        <textarea
          className={`mt-1 w-full ${controlClass}`}
          rows={2}
          value={draft.description}
          maxLength={500}
          onChange={(event) => edit({ description: event.target.value })}
        />
      </label>
      <section aria-label={text("values")} className="rounded-md border border-border p-3">
        <div className="mb-2 flex items-center gap-2">
          <h3 className="text-sm font-semibold text-text">{text("values")}</h3>
          <span className="grow text-sm text-text-muted">
            {text("count", { count: draft.values.length })}
          </span>
          <Button
            variant="ghost"
            size="sm"
            aria-label={text(large ? "shrink" : "enlarge")}
            onPress={() => setLarge(!large)}
          >
            {large ? (
              <Minimize2 className="size-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="size-4" aria-hidden="true" />
            )}
          </Button>
          <MenuTrigger>
            <MenuButton variant="ghost" size="sm" aria-label={text("options")}>
              <Settings className="size-4" aria-hidden="true" />
            </MenuButton>
            <Menu width="settings" onAction={(key) => setPanel(key as Panel)}>
              {(["unused", "predefined", "bulk"] as const).map((one) => (
                <MenuItem key={one} id={one}>
                  {text(one)}
                </MenuItem>
              ))}
            </Menu>
          </MenuTrigger>
        </div>
        {panel === "unused" ? (
          <UnusedValues draft={draft} onChange={change} onClose={() => setPanel(null)} />
        ) : null}
        {panel === "predefined" ? (
          <PredefinedValues onAdd={add} onClose={() => setPanel(null)} />
        ) : null}
        {panel === "bulk" ? <BulkValues onAdd={add} onClose={() => setPanel(null)} /> : null}
        {notice ? (
          <p role="status" className="mb-2 text-sm text-text-muted">
            {notice}
          </p>
        ) : null}
        {valueError ? (
          <p role="alert" className="mb-2 text-sm text-danger">
            {valueError}
          </p>
        ) : null}
        <ValueRows
          draft={draft}
          limit={limit}
          tall={large}
          query={query}
          onQuery={setQuery}
          onChange={change}
          onPasteAt={pasteAt}
          onLimitError={(message) => {
            setNotice("");
            setValueError(message);
          }}
        />
        <Button
          variant="ghost"
          size="sm"
          onPress={() => {
            setQuery("");
            edit({ values: [...draft.values, newValue()] });
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          {text("add")}
        </Button>
      </section>
      <fieldset className="text-sm text-text">
        <legend>{text("order")}</legend>
        <div className="mt-1 flex gap-5">
          {([false, true] as const).map((alphabetical) => (
            <label key={String(alphabetical)} className="flex items-center gap-2">
              <input
                type="radio"
                name="set-order"
                checked={draft.alphabetical === alphabetical}
                onChange={() => edit({ alphabetical })}
              />
              {text(alphabetical ? "alphabetical" : "entered")}
            </label>
          ))}
        </div>
        <p className="mt-1 text-text-muted">{text("orderHelp")}</p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-text">
        <input
          type="checkbox"
          checked={draft.colors}
          onChange={(event) => edit({ colors: event.target.checked })}
        />
        {text("colors")}
      </label>
      {deletableSet && (
        <div>
          <span title={deletableSet.usedIn.length ? text("inUse") : undefined}>
            <Button
              variant="secondary"
              size="sm"
              isDisabled={busy || deletableSet.usedIn.length > 0}
              aria-label={text("deleteSet", { name: deletableSet.name })}
              onPress={() => {
                clear();
                setConfirmDelete(true);
              }}
            >
              {t("common.actions.delete")}
            </Button>
          </span>
          <ConfirmDialog
            tone="danger"
            isOpen={confirmDelete}
            onOpenChange={(open) => {
              if (!open) {
                clear();
                setConfirmDelete(false);
              }
            }}
            title={text("deleteTitle", { name: deletableSet.name })}
            message={text("deleteMessage")}
            confirmLabel={text("deleteConfirm")}
            cancelLabel={t("common.actions.cancel")}
            busy={busy}
            errorMessage={error}
            onConfirm={async () => {
              if (await run(() => deleteGlobalSet(orgSlug, deletableSet.id, deletableSet.name)))
                onSaved();
            }}
          />
        </div>
      )}
    </PipelineModal>
  );
}

function ValueRows({
  draft,
  limit,
  tall,
  query,
  onQuery,
  onChange,
  onPasteAt,
  onLimitError,
}: {
  draft: SetDraft;
  limit: number;
  tall: boolean;
  query: string;
  onQuery: (query: string) => void;
  onChange: (draft: SetDraft) => void;
  onPasteAt: (insertAt: number, pasted: string) => string | undefined;
  onLimitError: (message: string) => void;
}) {
  const t = useUiTranslations();
  const text = useText();
  const [dragged, setDragged] = useState<number | null>(null);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocusRef = useRef<string | null>(null);
  useEffect(() => {
    const key = pendingFocusRef.current;
    if (!key) return;
    const node = inputRefs.current.get(key);
    if (node) {
      node.focus();
      pendingFocusRef.current = null;
    }
  });
  const { values } = draft;
  const update = (key: string, next: Partial<DraftValue>) =>
    onChange({
      ...draft,
      values: values.map((one) => (one.key === key ? { ...one, ...next } : one)),
    });
  const found = values
    .map((one, index) => ({ one, index }))
    .filter(({ one }) => !query.trim() || containsText(one.label, query.trim()));
  // New values stand at the end, where they are typed in.
  const shown =
    found.length > SHOWN
      ? [...found.slice(0, SHOWN), ...found.slice(SHOWN).filter(({ one }) => !one.value)]
      : found;
  const move = (from: number, to: number) =>
    onChange({ ...draft, values: moved(values, from, to) });
  return (
    <>
      {values.length > 20 ? (
        <input
          type="search"
          aria-label={text("find")}
          placeholder={text("find")}
          value={query}
          className={`mb-2 w-full ${controlClass}`}
          onChange={(event) => onQuery(event.target.value)}
        />
      ) : null}
      <ol className={`flex flex-col gap-1.5 overflow-y-auto ${tall ? "max-h-[60vh]" : "max-h-72"}`}>
        {shown.map(({ one, index }) => {
          const name = one.label.trim() || text("value", { number: index + 1 });
          return (
            <li
              key={one.key}
              data-dragged={dragged === index || undefined}
              className="flex items-center gap-1 data-dragged:opacity-50"
              onDragOver={(event: DragEvent) => {
                if (dragged !== null) event.preventDefault();
              }}
              onDrop={(event: DragEvent) => {
                if (dragged === null) return;
                event.preventDefault();
                if (dragged !== index) move(dragged, index);
                setDragged(null);
              }}
            >
              {/* The buttons beside it do the same with the keyboard. */}
              {/* biome-ignore lint/a11y/noStaticElementInteractions: a handle for the pointer only */}
              <span
                draggable
                title={text("drag", { name })}
                className="cursor-grab p-1 text-text-muted"
                onDragStart={(event: DragEvent) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", name);
                  setDragged(index);
                }}
                onDragEnd={() => setDragged(null)}
              >
                <GripVertical className="size-4" aria-hidden="true" />
              </span>
              <input
                ref={(node) => {
                  if (node) inputRefs.current.set(one.key, node);
                  else inputRefs.current.delete(one.key);
                }}
                aria-label={text("value", { number: index + 1 })}
                value={one.label}
                maxLength={MAX_OPTION_LENGTH}
                className={`min-w-0 grow ${controlClass}`}
                onChange={(event) => update(one.key, { label: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (values.length >= limit) {
                      onLimitError(
                        t("serverErrors.messages.globalSetValueLimit", { max: String(limit) }),
                      );
                      return;
                    }
                    const added = newValue();
                    const next = [...values];
                    next.splice(index + 1, 0, added);
                    pendingFocusRef.current = added.key;
                    onChange({ ...draft, values: next });
                  }
                }}
                onPaste={(event) => {
                  const pasted = event.clipboardData?.getData("text") ?? "";
                  if (hasMultipleLines(pasted)) {
                    event.preventDefault();
                    const focusKey = onPasteAt(index, pasted);
                    if (focusKey) pendingFocusRef.current = focusKey;
                  }
                }}
              />
              {draft.colors ? (
                <>
                  <span
                    aria-hidden="true"
                    className="size-3 shrink-0 rounded-full border border-border"
                    style={{ backgroundColor: picklistColor(one.color) }}
                  />
                  <select
                    aria-label={t("settings.fieldEditor.colorOf", { name })}
                    value={one.color ?? ""}
                    className="rounded-md border border-border bg-surface px-1 py-1 text-sm"
                    onChange={(event) =>
                      update(one.key, {
                        color: PICKLIST_COLORS.find((color) => color === event.target.value),
                      })
                    }
                  >
                    <option value="">{t("settings.fieldEditor.colors.none")}</option>
                    {PICKLIST_COLORS.map((color) => (
                      <option key={color} value={color}>
                        {t(`settings.fieldEditor.colors.${color}`)}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              <MoveButtons
                name={name}
                index={index}
                count={values.length}
                onMove={(to) => move(index, to)}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={text("remove", { name })}
                onPress={() => onChange(withoutValue(draft, one.key))}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ol>
      {found.length > shown.length ? (
        <p className="mt-2 text-sm text-text-muted">
          {text("more", { count: found.length - shown.length })}
        </p>
      ) : null}
    </>
  );
}

function PanelBox({
  title,
  onClose,
  children,
  action,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  action?: ReactNode;
}) {
  const text = useText();
  return (
    <section
      aria-label={title}
      className="mb-3 flex flex-col gap-2 rounded-md border border-border bg-surface-muted p-3"
    >
      <h4 className="text-sm font-semibold text-text">{title}</h4>
      {children}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onPress={onClose}>
          {text("close")}
        </Button>
        {action}
      </div>
    </section>
  );
}

function UnusedValues({
  draft,
  onChange,
  onClose,
}: {
  draft: SetDraft;
  onChange: (draft: SetDraft) => void;
  onClose: () => void;
}) {
  const text = useText();
  const { unused } = draft;
  return (
    <PanelBox
      title={text("unused")}
      onClose={onClose}
      action={
        unused.length ? (
          <Button
            size="sm"
            onPress={() => onChange(withRestored(draft, new Set(unused.map(({ key }) => key))))}
          >
            {text("restoreAll")}
          </Button>
        ) : null
      }
    >
      <p className="text-sm text-text-muted">{text(unused.length ? "unusedHelp" : "noUnused")}</p>
      <ul className="max-h-60 overflow-y-auto text-sm text-text">
        {unused.map((one) => (
          <li key={one.key} className="flex items-center gap-2 py-1">
            <span className="grow break-words">{one.label}</span>
            <Button
              variant="secondary"
              size="sm"
              aria-label={text("restore", { name: one.label })}
              onPress={() => onChange(withRestored(draft, new Set([one.key])))}
            >
              {text("restoreShort")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={text("purge", { name: one.label })}
              onPress={() =>
                onChange({ ...draft, unused: unused.filter((other) => other !== one) })
              }
            >
              {text("purgeShort")}
            </Button>
          </li>
        ))}
      </ul>
    </PanelBox>
  );
}

function PredefinedValues({
  onAdd,
  onClose,
}: {
  onAdd: (labels: readonly string[]) => void;
  onClose: () => void;
}) {
  const text = useText();
  const [list, setList] = useState<string>(PREDEFINED_LISTS[0] ?? "");
  const labels = text(`predefinedLists.${list}.values`).split("\n");
  return (
    <PanelBox
      title={text("predefined")}
      onClose={onClose}
      action={
        <Button size="sm" onPress={() => onAdd(labels)}>
          {text("predefinedAdd")}
        </Button>
      }
    >
      <label className="block text-sm text-text">
        {text("predefinedList")}
        <select
          className={`mt-1 w-full ${controlClass}`}
          value={list}
          onChange={(event) => setList(event.target.value)}
        >
          {PREDEFINED_LISTS.map((id) => (
            <option key={id} value={id}>
              {text(`predefinedLists.${id}.name`)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-text-muted">{labels.join(", ")}</p>
    </PanelBox>
  );
}

function BulkValues({
  onAdd,
  onClose,
}: {
  onAdd: (labels: readonly string[]) => string | null;
  onClose: () => void;
}) {
  const text = useText();
  const [lines, setLines] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <PanelBox
      title={text("bulk")}
      onClose={onClose}
      action={
        <Button
          size="sm"
          isDisabled={!lines.trim()}
          onPress={() => {
            const problem = onAdd(lines.split(/\r\n|\r|\n/));
            if (problem) setError(problem);
          }}
        >
          {text("bulkAdd")}
        </Button>
      }
    >
      <label className="block text-sm text-text">
        {text("bulkHelp")}
        <textarea
          className={`mt-1 w-full ${controlClass}`}
          rows={6}
          value={lines}
          onChange={(event) => {
            setLines(event.target.value);
            if (error) setError(null);
          }}
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </PanelBox>
  );
}
