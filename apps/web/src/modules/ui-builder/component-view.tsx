"use client";

import type { PartOf } from "@crm/core/canvas/model";
import { isAppError } from "@crm/core/errors";
import type { ModuleApiName } from "@crm/core/records";
import {
  type ComponentDefinition,
  type ComponentElement,
  type ElementAction,
  type ElementOf,
  fillAddress,
  fillTemplate,
  type OpenedComponent,
  type OpenedFrom,
} from "@crm/core/ui-components/model";
import { webAddress } from "@crm/core/web-tabs/model";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { canQuickCreate, QuickCreateDialog } from "@/components/records/form/quick-create-dialog";
import { CellValue } from "@/components/records/list/cell-value";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { usePermissions } from "@/lib/access";
import { moduleAllows } from "@/lib/access/module-allows";
import { useModule, useRecordList, useUserNames, useView, useViews } from "@/lib/api/client/hooks";
import { moduleCreatePath, moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { useCurrentUserId } from "@/lib/preferences";
import { valueText } from "@/lib/records/value-text";
import { CanvasButton } from "@/modules/canvas/render/action";
import { fixedStore } from "@/modules/canvas/render/store";
import { textIn } from "@/modules/canvas/render/text";
import { type CanvasParts, CanvasSheet } from "@/modules/canvas/render/view";
import { moduleEntry } from "@/modules/directory";
import { type Ask, ComponentRun, type RunSnapshot } from "./component-run";
import { askComponent } from "./run-api";
import { themedComponentDesign } from "./templates";
import "@/components/parts.css";

const nothing = () => null;

/** A component at work: its sheet, what people type into it and the answers of its queries. */
export function ComponentView({
  orgSlug,
  from,
  opened,
  onClose,
}: {
  orgSlug: string;
  from: OpenedFrom;
  opened: OpenedComponent;
  /** Omitted where the component is no window that could be closed. */
  onClose?: () => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const router = useRouter();
  const userId = useCurrentUserId();
  const userName = useUserNames()[userId ?? ""] ?? "";
  const [creating, setCreating] = useState<string | null>(null);
  const { definition, arguments: given } = opened;
  const run = useMemo(() => {
    const ask: Ask = (query, params) =>
      // The builder tries queries that no published component has yet, by their stored name.
      askComponent(orgSlug, from, from.kind === "trial" ? query.query : query.name, params);
    return new ComponentRun(definition, given, ask, (error) =>
      isAppError(error) ? error.message : null,
    );
  }, [orgSlug, from, definition, given]);
  useEffect(() => run.meet({ id: userId ?? "", name: userName }), [run, userId, userName]);
  useEffect(() => {
    run.start();
    return () => run.stop();
  }, [run]);
  const snapshot = useSyncExternalStore(run.subscribe, run.snapshot, run.snapshot);
  const store = useMemo(() => fixedStore(themedComponentDesign(definition)), [definition]);

  const perform = async (actions: readonly ElementAction[]) => {
    const say = (title: string, variant: "info" | "danger" = "info") => toast({ variant, title });
    for (const action of actions) {
      // Read anew each time: the action before may have changed a value.
      const { scope } = run.snapshot();
      if (action.do === "run") await run.run(action.query);
      else if (action.do === "set") run.set(action.input, fillTemplate(action.value, scope));
      else if (action.do === "message") say(fillTemplate(action.text, scope));
      else if (action.do === "create") setCreating(action.module);
      else if (action.do === "record") {
        const id = fillTemplate(action.record, scope).trim();
        if (id) router.push(moduleRecordPath(orgSlug, action.module, encodeURIComponent(id)));
        else say(t("uiBuilder.run.noRecord"));
      } else if (action.do === "link") {
        const address = webAddress(fillAddress(action.address, scope));
        if (address) window.open(address.href, "_blank", "noopener,noreferrer");
        else say(t("uiBuilder.run.noAddress"), "danger");
      } else onClose?.();
    }
  };
  const parts: CanvasParts = {
    field: nothing,
    button: nothing,
    image: nothing,
    text: (text) => fillTemplate(text, snapshot.scope),
    element: (part) => (
      <ElementView
        part={part}
        orgSlug={orgSlug}
        run={run}
        snapshot={snapshot}
        onPress={(actions) => void perform(actions)}
      />
    ),
  };
  return (
    <>
      <CanvasSheet store={store} parts={parts} language={language} className="ui-component" />
      {creating ? (
        <NewRecord
          orgSlug={orgSlug}
          module={creating}
          onDone={(created) => {
            setCreating(null);
            if (!created) return;
            toast({ variant: "success", title: t("uiBuilder.run.created") });
            run.refresh();
          }}
        />
      ) : null}
    </>
  );
}

/** The parts of a component on the sheet of the builder: they look alike and do nothing. */
export function useDesignParts(definition: ComponentDefinition, orgSlug: string): CanvasParts {
  const run = useMemo(
    () => new ComponentRun(definition, {}, () => Promise.reject(new Error("Not running"))),
    [definition],
  );
  return useMemo(
    () => ({
      field: nothing,
      button: nothing,
      image: nothing,
      element: (part) => (
        <ElementView part={part} orgSlug={orgSlug} run={run} snapshot={run.snapshot()} design />
      ),
    }),
    [run, orgSlug],
  );
}

interface ElementProps<K extends ComponentElement["kind"]> {
  element: ElementOf<K>;
  orgSlug: string;
  run: ComponentRun;
  snapshot: RunSnapshot;
  design?: boolean;
}

function ElementView({
  part,
  onPress,
  ...rest
}: Omit<ElementProps<"input">, "element"> & {
  part: PartOf<"element">;
  onPress?: (actions: readonly ElementAction[]) => void;
}) {
  const { element } = part;
  switch (element.kind) {
    case "input":
      return <InputElement {...rest} element={element} />;
    case "table":
      return <TableElement {...rest} element={element} />;
    case "list":
      return <ListElement {...rest} element={element} />;
    case "button":
      return (
        <CanvasButton
          part={{
            ...{ id: part.id, type: "button", action: "", caption: element.label },
            ...{ look: element.look, icon: element.icon, style: part.style },
          }}
          action={{ id: part.id, label: "", onPress: () => onPress?.(element.actions) }}
          inert={rest.design}
        />
      );
  }
}

function InputElement({ element, run, snapshot, design }: ElementProps<"input">) {
  const language = useUiLanguage();
  const t = useUiTranslations();
  const value = snapshot.inputs[element.key] ?? "";
  const label = textIn(element.label, language);
  const change = (next: string | boolean) => run.set(element.key, next);
  if (element.input === "checkbox")
    return (
      <label className="ui-component-check">
        <input
          type="checkbox"
          tabIndex={design ? -1 : undefined}
          checked={value === true}
          onChange={(event) => change(event.target.checked)}
        />
        {label}
      </label>
    );
  const text = String(value);
  const props = {
    className: `${controlClass} w-full`,
    tabIndex: design ? -1 : undefined,
    value: text,
    onChange: (event: { target: { value: string } }) => change(event.target.value),
  };
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is below
    <label className="ui-component-input">
      <span>{label}</span>
      {element.input === "textarea" ? (
        <textarea {...props} className={`${props.className} h-auto py-2`} rows={3} />
      ) : element.input === "select" ? (
        <select {...props}>
          <option value="">{t("uiBuilder.run.choose")}</option>
          {[...new Set([...element.options, ...(text ? [text] : [])])].map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...props}
          type={element.input}
          step={element.input === "number" ? "any" : undefined}
        />
      )}
    </label>
  );
}

function TableElement({ element, run, snapshot, design }: ElementProps<"table">) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const format = useFormat();
  const names = useUserNames();
  const [page, setPage] = useState(0);
  const { result, rows, loading, failed } = snapshot.answers[element.query] ?? {
    ...{ result: null, rows: [], loading: false, failed: null },
  };
  const from = Math.min(page, Math.max(0, Math.ceil(rows.length / element.rows) - 1));
  const answered = result?.columns ?? [];
  const columns = element.columns.length
    ? element.columns.map(({ field, title }) => ({
        key: field,
        title: textIn(title, language) || field,
        field: answered.find(({ key }) => key === field)?.field ?? null,
      }))
    : answered.map(({ key, field }) => ({ key, title: key, field }));
  const note = failed
    ? (failed.message ?? t("uiBuilder.run.failed"))
    : design
      ? element.query
        ? t("uiBuilder.design.query", { name: element.query })
        : t("uiBuilder.design.noQuery")
      : result && !rows.length
        ? (element.empty && textIn(element.empty, language)) || t("uiBuilder.run.noRows")
        : null;
  return (
    <Rows
      name={element.key}
      busy={loading}
      columns={columns.map(({ key, title }) => ({ key, title }))}
      rows={rows.slice(from * element.rows, (from + 1) * element.rows).map((row, index) => ({
        id: String(from * element.rows + index),
        cells: columns.map(({ key, field }) => {
          const value = (row[key] ?? null) as Parameters<typeof valueText>[1];
          return value === null
            ? ""
            : field && field.apiName !== "id"
              ? valueText(field, value, names, format)
              : String(value);
        }),
        choose: () => run.select(element.key, String(from * element.rows + index), row),
      }))}
      selected={snapshot.selected[element.key]?.id}
      note={note}
      failed={failed !== null}
      page={{ at: from, count: Math.ceil(rows.length / element.rows), go: setPage }}
      more={result?.more ? t("uiBuilder.run.more", { count: rows.length }) : null}
    />
  );
}

/** How many columns of a view a list shows. */
const LIST_COLUMNS = 5;

function ListElement(props: ElementProps<"list">) {
  const { element, design } = props;
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const permissions = usePermissions();
  const closed = !element.module || !moduleAllows(permissions, element.module, "view");
  if (design || closed)
    return (
      <Rows
        name={element.key}
        columns={[]}
        rows={[]}
        note={
          !element.module
            ? t("uiBuilder.design.noModule")
            : design
              ? t("uiBuilder.design.module", { name: display.getModulePlural(element.module) })
              : t("uiBuilder.run.closedModule")
        }
      />
    );
  return <ModuleRows {...props} />;
}

function ModuleRows({ element, orgSlug, run, snapshot }: ElementProps<"list">) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const names = useUserNames();
  const [page, setPage] = useState(1);
  const module = element.module as ModuleApiName;
  const metadata = useModule(module);
  const views = useViews(module);
  const known = views.data;
  // A view that is gone, or not this person's, gives way to the one the module opens with.
  const viewId = (
    known?.find(({ id }) => id === element.view) ??
    known?.find(({ isDefault }) => isDefault) ??
    known?.[0]
  )?.id;
  const view = useView(module, viewId ?? "");
  const list = useRecordList(module, { viewId: viewId ?? "", page, perPage: element.rows });
  const linkField = moduleEntry(module)?.list.linkField ?? "";
  const adapted = metadata.data && display.adaptModule(metadata.data);
  const fields = [linkField, ...(view.data?.columns ?? []).filter((name) => name !== linkField)]
    .flatMap((name) => adapted?.fields.find(({ apiName }) => apiName === name) ?? [])
    .slice(0, LIST_COLUMNS);
  const records = list.data?.records ?? [];
  const failed = metadata.isError || views.isError || view.isError || list.isError;
  return (
    <Rows
      name={element.key}
      busy={!failed && (list.isPending || view.isPending || metadata.isPending)}
      columns={fields.map(({ apiName, label }) => ({ key: apiName, title: label }))}
      rows={records.map((record) => {
        const name = record.fields[linkField];
        return {
          id: record.id,
          cells: fields.map((field) => (
            <CellValue
              key={field.apiName}
              field={field}
              value={record.fields[field.apiName] ?? null}
              href={
                field.apiName === linkField
                  ? moduleRecordPath(orgSlug, module, record.id)
                  : undefined
              }
              ownerNames={names}
              format={format}
              orgSlug={orgSlug}
            />
          )),
          choose: () =>
            run.select(element.key, record.id, {
              ...record.fields,
              ...{ id: record.id, name: typeof name === "string" ? name : "" },
            }),
        };
      })}
      selected={snapshot.selected[element.key]?.id}
      note={
        failed
          ? t("uiBuilder.run.failed")
          : list.data && !records.length
            ? t("uiBuilder.run.noRows")
            : null
      }
      failed={failed}
      page={{
        at: page - 1,
        count: page + (list.data?.moreRecords ? 1 : 0),
        go: (at) => setPage(at + 1),
      }}
    />
  );
}

/** Rows of which one can be chosen; expressions read it as `selected`. */
function Rows({
  name,
  busy,
  columns,
  rows,
  selected,
  note,
  failed,
  page,
  more,
}: {
  name: string;
  busy?: boolean;
  columns: readonly { key: string; title: string }[];
  rows: readonly { id: string; cells: readonly React.ReactNode[]; choose: () => void }[];
  selected?: string;
  note?: string | null;
  failed?: boolean;
  page?: { at: number; count: number; go: (at: number) => void };
  more?: string | null;
}) {
  const t = useUiTranslations();
  const group = useId();
  // A query that waits for a button has nothing to show yet.
  if (!columns.length && !note && !busy) return null;
  return (
    <div className="ui-component-rows" aria-busy={busy || undefined}>
      <div className="ui-component-scroll">
        {columns.length ? (
          <table aria-label={name}>
            <thead>
              <tr>
                <th>
                  <span className="sr-only">{t("uiBuilder.run.chooseColumn")}</span>
                </th>
                {columns.map(({ key, title }) => (
                  <th key={key}>{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ id, cells, choose }, index) => (
                <tr key={id} data-selected={selected === id || undefined}>
                  <td>
                    <input
                      type="radio"
                      name={group}
                      aria-label={t("uiBuilder.run.chooseRow", { number: index + 1 })}
                      checked={selected === id}
                      onChange={choose}
                    />
                  </td>
                  {cells.map((cell, at) => (
                    <td key={columns[at]?.key}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
      {busy ? (
        <div className="ui-component-busy">
          <Spinner label={t("uiBuilder.run.loading")} />
        </div>
      ) : note ? (
        <p role={failed ? "alert" : undefined} data-failed={failed || undefined}>
          {note}
        </p>
      ) : null}
      {page && page.count > 1 ? (
        <div className="ui-component-pages">
          <Button
            variant="ghost"
            size="sm"
            isDisabled={page.at === 0}
            onPress={() => page.go(page.at - 1)}
          >
            {t("uiBuilder.run.back")}
          </Button>
          <span>{page.at + 1}</span>
          <Button
            variant="ghost"
            size="sm"
            isDisabled={page.at >= page.count - 1}
            onPress={() => page.go(page.at + 1)}
          >
            {t("uiBuilder.run.next")}
          </Button>
        </div>
      ) : null}
      {more ? <p>{more}</p> : null}
    </div>
  );
}

/** A new record in a window; modules that need the whole form open it. */
function NewRecord({
  orgSlug,
  module,
  onDone,
}: {
  orgSlug: string;
  module: string;
  onDone: (created: boolean) => void;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const { data, isError } = useModule(module as ModuleApiName);
  const whole = data !== undefined && !canQuickCreate(data);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as soon as it is known
  useEffect(() => {
    if (whole) router.push(moduleCreatePath(orgSlug, module));
    if (isError) toast({ variant: "danger", title: t("uiBuilder.run.closedModule") });
    if (whole || isError) onDone(false);
  }, [whole, isError]);
  if (!data || whole) return null;
  return (
    <QuickCreateDialog
      module={module as ModuleApiName}
      metadata={data}
      nameField={moduleEntry(module)?.list.linkField ?? ""}
      initialName=""
      onCreated={() => onDone(true)}
      onCancel={() => onDone(false)}
    />
  );
}
