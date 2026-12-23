"use client";

import type { FieldDependencyDefinition } from "@crm/core/customization";
import { formatDateTime } from "@crm/core/format";
import type { PicklistOption } from "@crm/core/records";
import { canDepend, parentChoices } from "@crm/core/records/field-dependencies";
import { searchKey } from "@crm/core/text";
import { Maximize2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MultiSelect } from "@/components/ui/multi-select";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { ModuleFrame } from "./module-frame";
import { FieldChoice, type RulesPageData, useRuleCommands, useRuleFields } from "./rule-parts";

/** From this many child values on, only the wide selector is offered. */
const WIDE_ONLY = 50;
/** From this many parent values on, the rows can be searched. */
const SEARCH_FROM = 10;

export interface MapDependencyPageData extends RulesPageData {
  dependencies: readonly FieldDependencyDefinition[];
}
type Mapping = Readonly<Record<string, readonly string[]>>;
interface Draft {
  id?: string;
  parent: string;
  child: string;
  values: Mapping;
}

function useText() {
  const t = useUiTranslations();
  return (key: string, values?: MessageValues) =>
    t(`settings.mapDependency.${key}` as MessageKey, values);
}

/** The pick lists of a module whose options follow another pick list. */
export function MapDependencyScreen({
  orgSlug,
  module,
  data,
}: {
  orgSlug: string;
  module: string;
  data: MapDependencyPageData;
}) {
  const t = useUiTranslations();
  const text = useText();
  const format = useFormat();
  const { label, fields } = useRuleFields(module, data);
  const { send, busy, alert, clear } = useRuleCommands(
    orgSlug,
    module,
    "fieldDependencies",
    data.revision,
  );
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<FieldDependencyDefinition | null>(null);

  const pair = (dependency: Pick<Draft, "parent" | "child">) =>
    `${label(dependency.parent)} → ${label(dependency.child)}`;

  if (draft)
    return (
      <ModuleFrame orgSlug={orgSlug} module={module} page="map-dependency">
        {alert}
        <MappingEditor
          key={draft.id ?? "new"}
          draft={draft}
          labels={{ parent: label(draft.parent), child: label(draft.child) }}
          parents={parentChoices(fields.find((field) => field.apiName === draft.parent) ?? {})}
          childValues={fields.find((field) => field.apiName === draft.child)?.picklist ?? []}
          busy={busy}
          onCancel={() => {
            clear();
            setDraft(null);
          }}
          onSave={async (values) => {
            const id = (apiName: string) =>
              data.fields.find((field) => field.apiName === apiName)?.id ?? apiName;
            const saved = await send(draft.id ? "PATCH" : "POST", {
              type: "fieldDependency.save",
              ...(draft.id ? { ruleId: draft.id } : {}),
              rule: { parent: id(draft.parent), child: id(draft.child), values },
            });
            if (saved) setDraft(null);
          }}
        />
      </ModuleFrame>
    );

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="map-dependency">
      {alert}
      <p className="mb-4 text-sm text-text-muted">{text("intro")}</p>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <LayoutChoice />
        <Button
          onPress={() => {
            clear();
            setChoosing(true);
          }}
        >
          {text("create")}
        </Button>
      </div>
      <div className="overflow-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-surface">
            <tr>
              {["parentField", "childField", "lastModified"].map((column) => (
                <th key={column} scope="col" className="px-4 py-3 font-semibold text-text">
                  {text(column)}
                </th>
              ))}
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">{text("actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.dependencies.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-sm text-text-muted">
                  {text("empty")}
                </td>
              </tr>
            ) : null}
            {data.dependencies.map((dependency) => (
              <tr key={dependency.id} className="border-b border-border last:border-0">
                <td className="px-4 py-3 text-text">{label(dependency.parent)}</td>
                <td className="px-4 py-3 text-text">{label(dependency.child)}</td>
                <td className="px-4 py-3 text-text">
                  <span className="block">{data.names[dependency.modifiedBy] ?? "—"}</span>
                  <span className="block text-text-muted">
                    {formatDateTime(dependency.modifiedTime, format)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      aria-label={text("editNamed", { name: pair(dependency) })}
                      onPress={() => {
                        clear();
                        setDraft(dependency);
                      }}
                    >
                      {t("settings.rules.edit")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      aria-label={text("deleteNamed", { name: pair(dependency) })}
                      onPress={() => {
                        clear();
                        setDeleting(dependency);
                      }}
                    >
                      {t("settings.rules.delete")}
                    </Button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {choosing ? (
        <FieldsDialog
          module={module}
          fields={fields}
          label={label}
          dependencies={data.dependencies}
          onClose={() => setChoosing(false)}
          onNext={(parent, child) => {
            setChoosing(false);
            setDraft({ parent, child, values: {} });
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={text("deleteTitle", { name: pair(deleting) })}
          message={text("deleteMessage")}
          confirmLabel={t("settings.rules.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          onConfirm={async () => {
            await send("DELETE", { type: "fieldDependency.delete", ruleId: deleting.id });
            setDeleting(null);
          }}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
        />
      ) : null}
    </ModuleFrame>
  );
}

/** Every module has one layout, so there is nothing else to choose yet. */
function LayoutChoice() {
  const text = useText();
  return (
    <label className="flex flex-col gap-1 text-sm text-text-muted">
      <span>{text("layout")}</span>
      <select className={controlClass} value="standard" onChange={() => {}}>
        <option value="standard">{text("standard")}</option>
      </select>
    </label>
  );
}

function FieldsDialog({
  module,
  fields,
  label,
  dependencies,
  onNext,
  onClose,
}: {
  module: string;
  fields: RulesPageData["fields"];
  label: (apiName: string) => string;
  dependencies: readonly FieldDependencyDefinition[];
  onNext: (parent: string, child: string) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const text = useText();
  const titleId = useId();
  const [parent, setParent] = useState("");
  const [child, setChild] = useState("");
  const option = (field: { apiName: string }) => ({
    id: field.apiName,
    label: label(field.apiName),
  });
  const parentOf = new Map(dependencies.map((item) => [item.child, item.parent]));
  /** Whether `field` already decides `parent`, directly or through others. */
  const above = (field: string) => {
    const seen = new Set<string>();
    for (let name = parentOf.get(parent); name && !seen.has(name); name = parentOf.get(name)) {
      if (name === field) return true;
      seen.add(name);
    }
    return false;
  };
  const children = fields.filter(
    (field) =>
      canDepend(module, field, "child") &&
      field.apiName !== parent &&
      !parentOf.has(field.apiName) &&
      !above(field.apiName),
  );
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <form
        className="space-y-5 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (parent && child) onNext(parent, child);
        }}
      >
        <h2 id={titleId} className="text-xl font-semibold text-text">
          {text("create")}
        </h2>
        <LayoutChoice />
        <FieldChoice
          label={text("parentField")}
          value={parent}
          options={fields.filter((field) => canDepend(module, field, "parent")).map(option)}
          onChange={(next) => {
            setParent(next);
            setChild("");
          }}
        />
        <fieldset disabled={!parent}>
          <FieldChoice
            label={text("childField")}
            value={child}
            options={children.map(option)}
            onChange={setChild}
          />
        </fieldset>
        <p className="text-sm text-text-muted">{text("missingNote")}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!parent || !child}>
            {text("next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

/** Only rows with a choice say anything; the order of the options carries no meaning. */
function cleaned(values: Mapping, childValues: readonly PicklistOption[]): Mapping {
  return Object.fromEntries(
    Object.entries(values).flatMap(([parent, chosen]) => {
      const kept = childValues
        .map((option) => option.storedValue)
        .filter((value) => chosen.includes(value));
      return kept.length ? [[parent, kept]] : [];
    }),
  );
}
const sameMapping = (a: Mapping, b: Mapping) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([key, value]) => value.join("\n") === b[key]?.join("\n"));

function MappingEditor({
  draft,
  labels,
  parents,
  childValues,
  busy,
  onSave,
  onCancel,
}: {
  draft: Draft;
  labels: { parent: string; child: string };
  parents: readonly PicklistOption[];
  childValues: readonly PicklistOption[];
  busy: boolean;
  onSave: (values: Mapping) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const text = useText();
  const [values, setValues] = useState<Mapping>(draft.values);
  const [query, setQuery] = useState("");
  const [wide, setWide] = useState<PicklistOption | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const next = cleaned(values, childValues);
  const changed = !sameMapping(next, cleaned(draft.values, childValues));
  const shown = parents.filter((option) =>
    searchKey(option.displayValue).includes(searchKey(query)),
  );
  const set = (parent: string, chosen: readonly string[]) =>
    setValues((current) => ({ ...current, [parent]: chosen }));
  const options = childValues.map((option) => ({
    id: option.storedValue,
    label: option.displayValue,
  }));

  return (
    <section aria-label={text("mappingTitle")}>
      <h2 className="text-lg font-semibold text-text">
        {text(draft.id ? "editFor" : "createFor", { layout: text("standard") })}
      </h2>
      <p className="mt-1 mb-4 text-sm text-text-muted">{text("mappingHelp")}</p>
      <div className="mb-3 flex items-center justify-between gap-4">
        {parents.length > SEARCH_FROM || query ? (
          <SearchBox label={text("searchParent")} value={query} onChange={setQuery} />
        ) : (
          <span />
        )}
        <Button variant="secondary" onPress={() => setPreviewing(true)}>
          {text("preview")}
        </Button>
      </div>
      <div className="overflow-auto rounded-lg border border-border">
        <table className="w-full text-left text-sm">
          <MappingHead labels={labels} />
          <tbody>
            {shown.map((option) => (
              <tr key={option.storedValue} className="border-b border-border last:border-0">
                <th scope="row" className="w-1/3 px-4 py-2 font-normal text-text">
                  {option.displayValue}
                </th>
                <td className="px-4 py-2">
                  <span className="flex items-center gap-2">
                    {childValues.length < WIDE_ONLY ? (
                      <span className="min-w-0 max-w-[480px] flex-1">
                        <MultiSelect
                          label={text("valuesFor", { value: option.displayValue })}
                          placeholder={text("allValues")}
                          options={options}
                          value={values[option.storedValue] ?? []}
                          disabled={busy}
                          onChange={(chosen) => set(option.storedValue, chosen)}
                        />
                      </span>
                    ) : (
                      <span className="min-w-0 max-w-[480px] flex-1 truncate text-text-muted">
                        {options
                          .filter((item) => values[option.storedValue]?.includes(item.id))
                          .map((item) => item.label)
                          .join(", ") || text("allValues")}
                      </span>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      isDisabled={busy}
                      aria-label={text("expand", { value: option.displayValue })}
                      onPress={() => setWide(option)}
                    >
                      <Maximize2 aria-hidden className="size-4" />
                    </Button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-sm text-text-muted">{text("unmappedNote")}</p>
      <div className="mt-5 flex justify-end gap-3">
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => (changed ? setLeaving(true) : onCancel())}
        >
          {t("common.actions.cancel")}
        </Button>
        <Button
          isDisabled={busy || !changed || Object.keys(next).length === 0}
          onPress={() => onSave(next)}
        >
          {t("common.actions.save")}
        </Button>
      </div>
      {wide ? (
        <ValuesDialog
          title={text("chooseFor", { value: wide.displayValue })}
          options={options}
          chosen={values[wide.storedValue] ?? []}
          onClose={() => setWide(null)}
          onDone={(chosen) => {
            set(wide.storedValue, chosen);
            setWide(null);
          }}
        />
      ) : null}
      {previewing ? (
        <PreviewDialog
          labels={labels}
          parents={parents}
          options={options}
          values={next}
          onClose={() => setPreviewing(false)}
        />
      ) : null}
      {leaving ? (
        <ConfirmDialog
          isOpen
          title={text("leaveTitle")}
          message={text("leaveMessage")}
          confirmLabel={text("leave")}
          cancelLabel={text("stay")}
          onConfirm={onCancel}
          onOpenChange={(open) => {
            if (!open) setLeaving(false);
          }}
        />
      ) : null}
    </section>
  );
}

function SearchBox({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="search"
      className={`${controlClass} w-72`}
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function MappingHead({ labels }: { labels: { parent: string; child: string } }) {
  const text = useText();
  return (
    <thead className="border-b border-border bg-surface">
      <tr>
        <th scope="col" className="px-4 py-3 font-semibold text-text">
          {text("parentColumn", { field: labels.parent })}
        </th>
        <th scope="col" className="px-4 py-3 font-semibold text-text">
          {text("childColumn", { field: labels.child })}
        </th>
      </tr>
    </thead>
  );
}

interface Choice {
  id: string;
  label: string;
}

/** The wide selector: search, all at once, and a range with Shift. */
function ValuesDialog({
  title,
  options,
  chosen,
  onDone,
  onClose,
}: {
  title: string;
  options: readonly Choice[];
  chosen: readonly string[];
  onDone: (chosen: readonly string[]) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const text = useText();
  const titleId = useId();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(chosen));
  const [query, setQuery] = useState("");
  const last = useRef<string | null>(null);
  const shown = options.filter((option) => searchKey(option.label).includes(searchKey(query)));
  const mark = (ids: readonly string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  const all = shown.length > 0 && shown.every((option) => selected.has(option.id));
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="flex max-h-[85vh] flex-col gap-4 p-8">
        <h2 id={titleId} className="text-xl font-semibold text-text">
          {title}
        </h2>
        <SearchBox label={t("common.actions.search")} value={query} onChange={setQuery} />
        <label className="flex items-center gap-2 text-sm font-semibold text-text">
          <input
            type="checkbox"
            checked={all}
            onChange={() =>
              mark(
                shown.map((option) => option.id),
                !all,
              )
            }
          />
          {text("selectAll")}
        </label>
        <div className="min-h-0 flex-1 overflow-auto">
          {shown.map((option, index) => (
            <label key={option.id} className="flex items-center gap-2 py-1 text-sm text-text">
              <input
                type="checkbox"
                checked={selected.has(option.id)}
                onChange={(event) => {
                  const from = shown.findIndex((item) => item.id === last.current);
                  const range =
                    (event.nativeEvent as MouseEvent).shiftKey && from >= 0
                      ? shown.slice(Math.min(from, index), Math.max(from, index) + 1)
                      : [option];
                  mark(
                    range.map((item) => item.id),
                    event.target.checked,
                  );
                  last.current = option.id;
                }}
              />
              {option.label}
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button
            onPress={() =>
              onDone(options.map((option) => option.id).filter((id) => selected.has(id)))
            }
          >
            {text("done")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}

function PreviewDialog({
  labels,
  parents,
  options,
  values,
  onClose,
}: {
  labels: { parent: string; child: string };
  parents: readonly PicklistOption[];
  options: readonly Choice[];
  values: Mapping;
  onClose: () => void;
}) {
  const text = useText();
  const titleId = useId();
  const [query, setQuery] = useState("");
  const shown = parents.filter((option) =>
    searchKey(option.displayValue).includes(searchKey(query)),
  );
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby={titleId}
      panelStyle={{ width: "min(760px, 95vw)" }}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="flex max-h-[85vh] flex-col gap-4 p-8">
        <h2 id={titleId} className="text-xl font-semibold text-text">
          {text("preview")}
        </h2>
        <p className="text-sm text-text-muted">
          {text("layoutNamed", { layout: text("standard") })}
        </p>
        <SearchBox label={text("searchParent")} value={query} onChange={setQuery} />
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <MappingHead labels={labels} />
            <tbody>
              {shown.map((option) => (
                <tr key={option.storedValue} className="border-b border-border last:border-0">
                  <th scope="row" className="px-4 py-2 font-normal text-text">
                    {option.displayValue}
                  </th>
                  <td className="px-4 py-2 text-text">
                    {options
                      .filter((item) => values[option.storedValue]?.includes(item.id))
                      .map((item) => item.label)
                      .join(", ") || text("allValues")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex justify-end">
          <Button onPress={onClose}>{text("close")}</Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
