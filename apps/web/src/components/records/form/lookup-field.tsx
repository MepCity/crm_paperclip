"use client";

import type {
  FieldValue,
  ModuleApiName,
  ModuleRecordReference,
  RecordData,
  RecordService,
} from "@crm/core/records";
import { sameText } from "@crm/core/text";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Popover } from "react-aria-components";
import { revealChoiceRow } from "@/components/ui/reveal-choice-row";
import { TextField, type TextFieldProps } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { readDefaultViewId } from "@/lib/api/client/default-view";
import {
  type ClientRecordService,
  useOptionalClientRecordService,
} from "@/lib/api/client/provider";
import { moduleEntry } from "@/modules/directory";

const SUGGESTION_LIMIT = 10;
const SEARCH_DELAY_MS = 200;

interface Suggestion {
  reference: ModuleRecordReference;
  name: string;
  detail: string;
}
interface Results {
  text: string;
  items: readonly Suggestion[];
  more: boolean;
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
  isInvalid,
  ...textField
}: LookupFieldProps) {
  const t = useUiTranslations();
  const clientService = useOptionalClientRecordService();
  const service = recordService ?? clientService;
  const listId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const viewIds = useRef(new Map<string, string>());
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const [active, setActive] = useState(0);

  const typed = typeof value === "string" ? value : "";
  const query = typed.trim();
  const current = results?.text === query ? results : null;
  const latestChange = useRef(onValueChange);
  latestChange.current = onValueChange;

  // biome-ignore lint/correctness/useExhaustiveDependencies: another module invalidates the hits
  useEffect(() => setResults(null), [module]);

  useEffect(() => {
    if (!service || !query) return;
    let live = true;
    const timer = setTimeout(async () => {
      let next: Results = { text: query, items: [], more: false };
      try {
        const viewId =
          viewIds.current.get(module) || ((await readDefaultViewId(service, module)) ?? "");
        viewIds.current.set(module, viewId);
        const page = await service.list(module, {
          viewId,
          page: 1,
          perPage: SUGGESTION_LIMIT,
          search: query,
        });
        next = {
          text: query,
          items: page.records.map((record) => suggestion(module, record)),
          more: page.moreRecords,
        };
      } catch {
        // No access or no connection: the entry stays unmatched and the form reports it.
      }
      if (!live) return;
      setResults(next);
      setActive(0);
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [module, query, service]);

  // Leaving with the full name of exactly one record means that record.
  useEffect(() => {
    if (focused || !left || !current || current.more) return;
    const exact = current.items.filter((item) => sameName(item.name, query));
    if (exact.length === 1 && exact[0]) latestChange.current(exact[0].reference);
  }, [focused, left, current, query]);

  const pick = (item: Suggestion) => {
    setOpen(false);
    onValueChange(item.reference);
  };

  const showList = open && focused && query !== "" && current !== null;
  const activeItem = showList ? current.items[active] : undefined;
  const optionId = (index: number) => `${listId}-${index}`;

  const onKeyDown = (event: KeyboardEvent) => {
    if (!showList) return;
    const count = current.items.length;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && count) {
      event.preventDefault();
      const next = (active + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
      setActive(next);
      const list = document.getElementById(listId);
      const row = document.getElementById(optionId(next));
      if (list && row) revealChoiceRow(list, row);
    } else if (event.key === "Enter" && activeItem) {
      event.preventDefault();
      event.stopPropagation();
      pick(activeItem);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  const unmatched =
    query && (errorMessage || (left && !focused && current))
      ? t("records.lookup.unmatched", { text: query, field: textField.label })
      : undefined;

  return (
    <div ref={frame} onKeyDownCapture={onKeyDown} data-lookup-field>
      <TextField
        {...textField}
        value={typed || text(value)}
        autoComplete="off"
        aria-controls={showList ? listId : undefined}
        aria-activedescendant={activeItem ? optionId(active) : undefined}
        isInvalid={isInvalid || Boolean(unmatched)}
        errorMessage={unmatched ?? errorMessage}
        onChange={(next) => {
          setLeft(false);
          setOpen(true);
          onValueChange(next.trim() === "" ? null : next);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setOpen(false);
          setLeft(true);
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
        {current?.items.length ? (
          <div
            id={listId}
            role="listbox"
            aria-label={textField.label}
            className="choice-scroll-list record-choice-list"
          >
            {current.items.map((item, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the entry keeps focus and owns the keys
              <div
                key={item.reference.id}
                id={optionId(index)}
                role="option"
                tabIndex={-1}
                aria-label={item.name}
                aria-selected={index === active}
                data-focused={index === active || undefined}
                className="record-choice-row"
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(item)}
              >
                <span>{item.name}</span>
                {item.detail ? <span className="text-text-muted">{item.detail}</span> : null}
              </div>
            ))}
          </div>
        ) : (
          <p id={listId} role="status" className="px-4 py-2 text-md text-text-muted">
            {t("records.lookup.noResults")}
          </p>
        )}
      </Popover>
    </div>
  );
}

function suggestion(module: ModuleApiName, record: RecordData): Suggestion {
  const linkField = moduleEntry(module)?.list.linkField;
  const name = (linkField && text(record.fields[linkField])) || record.id;
  // Tells records with the same name apart.
  const detail = [record.fields.Email, record.fields.Account_Name, record.fields.Phone]
    .map(text)
    .find((candidate) => candidate && candidate !== name);
  return { reference: { module, id: record.id, name }, name, detail: detail ?? "" };
}
