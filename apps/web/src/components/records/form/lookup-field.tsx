"use client";

import {
  type FieldValue,
  type ModuleApiName,
  type ModuleMetadata,
  type ModuleRecordReference,
  type RecordData,
  type RecordService,
  SEARCH_RELEVANCE_SORT_FIELD,
} from "@crm/core/records";
import { sameText } from "@crm/core/text";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Popover } from "react-aria-components";
import { revealChoiceRow } from "@/components/ui/reveal-choice-row";
import { TextField, type TextFieldProps } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useModulePermission } from "@/lib/access";
import { readDefaultViewId } from "@/lib/api/client/default-view";
import {
  type ClientRecordService,
  useOptionalClientRecordService,
} from "@/lib/api/client/provider";
import { moduleEntry } from "@/modules/directory";
import { canQuickCreate, QuickCreateDialog } from "./quick-create-dialog";

const SUGGESTION_LIMIT = 10;
const SEARCH_DELAY_MS = 200;

interface Suggestion {
  reference: ModuleRecordReference;
  name: string;
  detail: string;
}
interface LookupSource {
  module: ModuleApiName;
  service: RecordService | ClientRecordService;
}
interface Results extends LookupSource {
  text: string;
  items: readonly Suggestion[];
  failed?: boolean;
}

export interface LookupFieldProps
  extends Omit<TextFieldProps, "value" | "onChange" | "errorMessage" | "validate"> {
  module: ModuleApiName;
  /**
   * The chosen record, or the raw text while it matches no record yet. Keeping the text in the
   * value lets the form refuse to save it instead of dropping it.
   */
  value: FieldValue;
  onValueChange: (value: FieldValue) => void;
  errorMessage?: string;
  recordService?: RecordService | ClientRecordService;
  /** Leave empty suggestions unhighlighted when clearing a sheet cell. */
  autoHighlightEmpty?: boolean;
}

const text = (value: FieldValue | undefined): string =>
  typeof value === "string"
    ? value
    : value && typeof value === "object" && "name" in value && typeof value.name === "string"
      ? value.name
      : "";
const sameName = (left: string, right: string) => sameText(left.trim(), right.trim());

/** Lookup entry: type to search the target module, pick with the mouse or the keyboard. */
export function LookupField({
  module,
  value,
  onValueChange,
  errorMessage,
  recordService,
  autoHighlightEmpty = true,
  isInvalid,
  ...textField
}: LookupFieldProps) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const clientService = useOptionalClientRecordService();
  const service = recordService ?? clientService;
  const entry = moduleEntry(module);
  const mayCreate = useModulePermission(module, "create");
  const listId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const defaultView = useRef<(LookupSource & { id: string }) | null>(null);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [active, setActive] = useState<number | "create" | null>(null);
  const [moduleInfo, setModuleInfo] = useState<(LookupSource & { data: ModuleMetadata }) | null>(
    null,
  );
  const [creating, setCreating] = useState(false);

  const typed = typeof value === "string" ? value : "";
  const query = typed.trim();
  const current =
    results?.text === query && results.module === module && results.service === service
      ? results
      : null;
  const metadata =
    moduleInfo?.module === module && moduleInfo.service === service ? moduleInfo.data : null;
  const canOfferCreate = Boolean(entry && mayCreate && clientService);
  const showList = open && focused && Boolean(service) && !creating;
  const searching = Boolean(query) || showList;
  // Input handlers can run again before the controlled value has rendered.
  const latestQuery = useRef(query);
  latestQuery.current = query;
  const latestChange = useRef(onValueChange);
  latestChange.current = onValueChange;

  useEffect(() => {
    if (!service || !showList || !canOfferCreate || metadata) return;
    let live = true;
    void service.getModule(module).then(
      (data) => {
        if (live) setModuleInfo({ module, service, data });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [module, service, showList, canOfferCreate, metadata]);

  useEffect(() => {
    if (!service || !searching) return;
    let live = true;
    async function search(source: LookupSource["service"]) {
      let next: Results;
      try {
        const known = defaultView.current;
        const viewId =
          known?.module === module && known.service === source
            ? known.id
            : ((await readDefaultViewId(source, module)) ?? "");
        if (!live) return;
        defaultView.current = { module, service: source, id: viewId };
        const page = await source.list(module, {
          viewId,
          page: 1,
          perPage: SUGGESTION_LIMIT,
          ...(query
            ? { search: query, sort: { field: SEARCH_RELEVANCE_SORT_FIELD, order: "desc" } }
            : {}),
        });
        next = {
          module,
          service: source,
          text: query,
          items: page.records.map((record) => suggestion(module, record)),
        };
      } catch {
        next = { module, service: source, text: query, items: [], failed: true };
      }
      if (!live || latestQuery.current !== query) return;
      setResults(next);
      setActive((option) => (option === "create" ? option : null));
    }
    const timer = query ? setTimeout(() => void search(service), SEARCH_DELAY_MS) : undefined;
    if (!query) void search(service);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [module, query, service, searching]);

  // Exact names come before every other hit, so the first two establish uniqueness.
  const first = current?.items[0];
  const second = current?.items[1];
  const exact =
    query && first && sameName(first.name, query) && !(second && sameName(second.name, query))
      ? first.reference
      : undefined;

  // A search can finish after the input loses focus.
  useEffect(() => {
    if (!focused && !creating && left && exact) latestChange.current(exact);
  }, [focused, creating, left, exact]);

  const pick = (item: Suggestion) => {
    setOpen(false);
    setLeft(false);
    onValueChange(item.reference);
  };

  // Comes with the answer: rows arriving above it would move it under the pointer.
  const newRecordLabel =
    (current || creating) && entry && metadata && canOfferCreate && canQuickCreate(metadata)
      ? t("recordUi.picker.newRecord", {
          module: adapter.getModuleSingular(module, entry.singularLabel),
        })
      : null;
  const items = current?.items ?? [];
  const count = items.length + Number(newRecordLabel !== null);
  const firstIndex = current && (query || autoHighlightEmpty) ? 0 : -1;
  const activeIndex = active === "create" ? items.length : ((current && active) ?? firstIndex);
  const optionId = (index: number) => `${listId}-${index}`;
  const startCreate = () => {
    setOpen(false);
    setLeft(false);
    setCreating(true);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!showList || !(event.target instanceof HTMLInputElement) || event.nativeEvent.isComposing)
      return;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && count) {
      event.preventDefault();
      const down = event.key === "ArrowDown";
      const next =
        activeIndex < 0 ? (down ? 0 : count - 1) : (activeIndex + (down ? 1 : count - 1)) % count;
      setActive(next === items.length ? "create" : next);
      const row = document.getElementById(optionId(next));
      if (row?.parentElement) revealChoiceRow(row.parentElement, row);
    } else if (event.key === "Enter" && activeIndex >= 0 && activeIndex < count) {
      event.preventDefault();
      event.stopPropagation();
      if (latestQuery.current !== query) return;
      const item = items[activeIndex];
      if (item) pick(item);
      else startCreate();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  const unmatched =
    query && (errorMessage || (left && !focused && current && !exact))
      ? t("records.lookup.unmatched", { text: query, field: textField.label })
      : undefined;

  return (
    <>
      <div ref={frame} onKeyDownCapture={onKeyDown} data-lookup-field>
        <TextField
          {...textField}
          value={typed || text(value)}
          autoComplete="off"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-controls={showList && count > 0 ? listId : undefined}
          aria-activedescendant={
            showList && activeIndex >= 0 && activeIndex < count ? optionId(activeIndex) : undefined
          }
          isInvalid={isInvalid || Boolean(unmatched)}
          errorMessage={unmatched ?? errorMessage}
          onChange={(next) => {
            const nextQuery = next.trim();
            latestQuery.current = nextQuery;
            if (nextQuery !== query) {
              setResults(null);
              setActive(null);
            }
            setLeft(false);
            setOpen(true);
            onValueChange(nextQuery === "" ? null : next);
          }}
          onFocus={() => {
            setFocused(true);
            setLeft(false);
            setActive(null);
            if (!textField.isReadOnly && !textField.laterModule && (query || !text(value))) {
              if (!query) setResults(null);
              setOpen(true);
            }
          }}
          onBlur={() => {
            setFocused(false);
            setOpen(false);
            const matching = latestQuery.current === query ? exact : undefined;
            if (!creating && matching) onValueChange(matching);
            setLeft(!creating && !matching);
          }}
        />
        <Popover
          triggerRef={frame}
          isNonModal
          isOpen={showList}
          onOpenChange={setOpen}
          placement="bottom start"
          className="choice-scroll-panel record-choice-panel lookup-field-panel"
          style={{ width: frame.current?.offsetWidth }}
        >
          {items.length === 0 ? (
            <p role="status" className="px-4 py-2 text-md text-text-muted">
              {current
                ? current.failed
                  ? t("records.picker.loadFailed")
                  : t("records.lookup.noResults")
                : t("records.chrome.loadingMore")}
            </p>
          ) : null}
          {count > 0 ? (
            <div
              id={listId}
              role="listbox"
              aria-label={textField.label}
              className="choice-scroll-content"
            >
              {items.length > 0 ? (
                <div role="presentation" className="choice-scroll-list record-choice-list">
                  {items.map((item, index) => (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: the entry keeps focus and owns the keys
                    <div
                      key={item.reference.id}
                      id={optionId(index)}
                      role="option"
                      tabIndex={-1}
                      aria-label={item.reference.name}
                      aria-selected={index === activeIndex}
                      data-focused={index === activeIndex || undefined}
                      className="record-choice-row"
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => {
                        if (latestQuery.current === query) pick(item);
                      }}
                    >
                      <span>{item.reference.name}</span>
                      {item.detail ? <span className="text-text-muted">{item.detail}</span> : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {newRecordLabel ? (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the entry keeps focus and owns the keys
                <div
                  id={optionId(items.length)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={activeIndex === items.length}
                  data-focused={activeIndex === items.length || undefined}
                  className="record-choice-row lookup-create-row shrink-0 border-t border-panel-border"
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive("create")}
                  onClick={startCreate}
                >
                  {newRecordLabel}
                </div>
              ) : null}
            </div>
          ) : null}
        </Popover>
      </div>
      {creating && newRecordLabel && entry && metadata ? (
        <QuickCreateDialog
          module={module}
          metadata={metadata}
          nameField={entry.list.linkField}
          initialName={typed}
          onCreated={(record) => {
            setCreating(false);
            pick(suggestion(module, record));
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}
    </>
  );
}

function suggestion(module: ModuleApiName, record: RecordData): Suggestion {
  const linkField = moduleEntry(module)?.list.linkField;
  const name = linkField ? text(record.fields[linkField]) : "";
  // Tells records with the same name apart.
  const detail = [record.fields.Email, record.fields.Account_Name, record.fields.Phone]
    .map(text)
    .find((candidate) => candidate && candidate !== name);
  return {
    reference: { module, id: record.id, name: name || record.id },
    name,
    detail: detail ?? "",
  };
}
