"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useUiTranslations } from "@/i18n/client-provider";
import { saveBlob } from "@/lib/save-blob";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import { standardLists } from "@/modules/standard-lists";
import { ConnectionDetails, EntityDetails } from "./details";
import { connectionsCsv, drawingSvg, fieldsCsv } from "./files";
import { ModelList } from "./list";
import { ModelMap, type Picked, STRIPES } from "./map";
import {
  buildModel,
  CONNECTION_KINDS,
  type ConnectionKind,
  ENTITY_KINDS,
  type Entity,
  type EntityKind,
  FIELD_FILTERS,
  type FieldFilter,
  filterFields,
  type ModelModule,
  select,
} from "./model";
import { search, useModelNames } from "./names";

type ModelView = "map" | "list";
/** Notes and attachments belong to nearly every module and would cover the map with lines. */
const FIRST_KINDS = ENTITY_KINDS.filter((kind) => kind !== "attached");

const toggled = <T,>(set: ReadonlySet<T>, item: T): ReadonlySet<T> => {
  const next = new Set(set);
  if (!next.delete(item)) next.add(item);
  return next;
};

export function DataModelScreen({
  orgSlug,
  modules,
}: {
  orgSlug: string;
  modules: readonly ModelModule[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [refreshed, setRefreshed] = useState(false);
  const model = useMemo(() => buildModel(modules, standardLists), [modules]);
  const names = useModelNames(model);
  const params = useSearchParams();
  /** Null shows the introduction. */
  const [view, setView] = useState<ModelView | null>(() => {
    const asked = params.get("view");
    return asked === "map" || asked === "list" ? asked : null;
  });
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(() => {
    const focus = params.get("focus")?.split(",") ?? [];
    const known = focus.filter((id) => model.entities.some((entity) => entity.id === id));
    return known.length ? new Set(known) : null;
  });
  const [neighbours, setNeighbours] = useState(true);
  const [entityKinds, setEntityKinds] = useState<ReadonlySet<EntityKind>>(new Set(FIRST_KINDS));
  const [connectionKinds, setConnectionKinds] = useState<ReadonlySet<ConnectionKind>>(
    new Set(CONNECTION_KINDS),
  );
  const [fields, setFields] = useState<FieldFilter>("links");
  const [developer, setDeveloper] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Picked>(null);
  const [goTo, setGoTo] = useState<{ id: string } | null>(null);

  // The address keeps what is shown, for a bookmark and for the way back from a settings page.
  useEffect(() => {
    if (!view) return;
    const next = new URLSearchParams({ view });
    if (chosen?.size) next.set("focus", [...chosen].join(","));
    window.history.replaceState(null, "", `?${next}`);
  }, [view, chosen]);

  const shown = useMemo(
    () => select(model, { chosen, neighbours, entityKinds, connectionKinds }),
    [model, chosen, neighbours, entityKinds, connectionKinds],
  );
  const fieldsOf = useCallback((entity: Entity) => filterFields(entity.fields, fields), [fields]);
  const found = useMemo(() => search(model, names, query), [model, names, query]);
  const isShown = useMemo(() => new Set(shown.entities.map(({ id }) => id)), [shown]);

  if (!view)
    return (
      <section
        aria-label={t("dataModel.title")}
        className="flex flex-col items-center gap-4 rounded-lg border border-border bg-surface p-16 text-center shadow-xs"
      >
        <h2 className="text-xl font-semibold text-text">{t("dataModel.title")}</h2>
        <p className="max-w-2xl text-md text-text-muted">{t("dataModel.intro")}</p>
        <Button onPress={() => setView("map")}>{t("dataModel.create")}</Button>
        <p className="max-w-2xl text-sm text-text-muted">{t("dataModel.createHint")}</p>
      </section>
    );

  /** Opens the details and brings the entity into sight, choosing it when it was left out. */
  const visit = (id: string) => {
    if (!isShown.has(id)) setChosen(new Set([...(chosen ?? []), id]));
    setPicked({ kind: "entity", id });
    setGoTo({ id });
  };
  const pickConnection = (id: string) => setPicked({ kind: "connection", id });
  const entity = picked?.kind === "entity" ? names.entityOf(picked.id) : undefined;
  const connection =
    picked?.kind === "connection"
      ? model.connections.find(({ id }) => id === picked.id)
      : undefined;
  const shared = {
    ...{ orgSlug, model, names },
    onPickEntity: visit,
    onPickConnection: pickConnection,
  };

  const save = (kind: "picture" | "fields" | "connections") => {
    const words = {
      entity: t("dataModel.table.entity"),
      apiName: t("dataModel.panel.apiName"),
      kind: t("dataModel.panel.kind"),
      field: t("dataModel.panel.field"),
      dataType: t("dataModel.panel.dataType"),
      mandatory: t("dataModel.panel.mandatory"),
      unique: t("dataModel.panel.unique"),
      from: t("dataModel.panel.from"),
      to: t("dataModel.panel.to"),
      lists: t("dataModel.panel.lists"),
      yes: t("dataModel.panel.yes"),
      no: t("dataModel.panel.no"),
    };
    const file = t("dataModel.export.file");
    if (kind === "picture") {
      const more = (count: number) => t("dataModel.more", { count });
      const svg = drawingSvg(shown, names, fieldsOf, developer, more);
      saveBlob(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), `${file}.svg`);
      return;
    }
    const text = (kind === "fields" ? fieldsCsv : connectionsCsv)(shown, names, words);
    saveBlob(new Blob([text], { type: "text/csv;charset=utf-8" }), `${file}-${kind}.csv`);
  };

  return (
    <section
      aria-label={t("dataModel.title")}
      className="space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-60 grow">
          <h2 className="text-xl font-semibold text-text">{t("dataModel.title")}</h2>
          <p className="text-sm text-text-muted">{t("dataModel.users")}</p>
        </div>
        <fieldset className="flex rounded-md border border-border p-0.5">
          <legend className="sr-only">{t("dataModel.views")}</legend>
          {(["map", "list"] as const).map((item) => (
            <Button
              key={item}
              size="sm"
              variant={view === item ? "secondary" : "ghost"}
              aria-pressed={view === item}
              onPress={() => setView(item)}
            >
              {t(`dataModel.${item}`)}
            </Button>
          ))}
        </fieldset>
        <Button
          variant="secondary"
          isPending={refreshing}
          onPress={() => {
            startRefresh(() => router.refresh());
            setRefreshed(true);
          }}
        >
          {t("dataModel.refresh")}
        </Button>
        <MenuTrigger>
          <Button variant="secondary">{t("dataModel.export.title")}</Button>
          <Menu
            aria-label={t("dataModel.export.title")}
            onAction={(key) => save(key as "picture" | "fields" | "connections")}
          >
            <MenuItem id="picture">{t("dataModel.export.picture")}</MenuItem>
            <MenuItem id="fields">{t("dataModel.export.fields")}</MenuItem>
            <MenuItem id="connections">{t("dataModel.export.connections")}</MenuItem>
          </Menu>
        </MenuTrigger>
      </div>
      <p role="status" className="sr-only">
        {refreshed && !refreshing ? t("dataModel.refreshed") : ""}
      </p>
      <div className="flex items-stretch gap-4">
        <aside
          aria-label={t("dataModel.pick.title")}
          className="flex max-h-[720px] w-64 shrink-0 flex-col gap-3 overflow-y-auto"
        >
          <input
            type="search"
            aria-label={t("dataModel.pick.search")}
            placeholder={t("dataModel.pick.search")}
            className={`${controlClass} w-full`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              const [first] = found;
              if (event.key === "Enter" && query.trim() && first) visit(first.entity.id);
            }}
          />
          <div className="space-y-1 text-sm text-text">
            <p role="status" className="text-text-muted">
              {chosen
                ? t("dataModel.pick.chosen", { count: chosen.size })
                : t("dataModel.pick.count", {
                    shown: shown.entities.length,
                    all: model.entities.length,
                  })}
            </p>
            {chosen && (
              <>
                <Tick
                  label={t("dataModel.pick.neighbours")}
                  checked={neighbours}
                  onChange={() => setNeighbours(!neighbours)}
                />
                <Button variant="secondary" size="sm" onPress={() => setChosen(null)}>
                  {t("dataModel.pick.all")}
                </Button>
              </>
            )}
          </div>
          <ul className="min-h-40 grow overflow-y-auto rounded-md border border-border py-1 text-sm">
            {found.map(({ entity: item, field }) => {
              const name = names.entity(item.id);
              return (
                <li key={item.id} className="flex items-start gap-2 px-2 py-1">
                  <input
                    type="checkbox"
                    className="mt-1"
                    aria-label={t("dataModel.pick.choose", { name })}
                    checked={chosen?.has(item.id) ?? false}
                    onChange={() => {
                      const next = toggled(chosen ?? new Set<string>(), item.id);
                      setChosen(next.size ? next : null);
                    }}
                  />
                  <button
                    type="button"
                    className={`min-w-0 text-left hover:underline ${isShown.has(item.id) ? "text-text" : "text-text-muted"}`}
                    onClick={() => visit(item.id)}
                  >
                    <span
                      aria-hidden="true"
                      className="mr-1.5 inline-block size-2 rounded-full"
                      style={{ background: STRIPES[item.kind] }}
                    />
                    {name}
                    {field && (
                      <span className="block text-xs text-text-muted">
                        {t("dataModel.pick.field", { name: names.field(item, field) })}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
            {!found.length && (
              <li className="px-3 py-2 text-text-muted">{t("dataModel.pick.none")}</li>
            )}
          </ul>
          <details open className="space-y-3 text-sm text-text">
            <summary className="cursor-pointer font-semibold">
              {t("dataModel.filter.title")}
            </summary>
            <div className="space-y-3 pt-2">
              <Choice<FieldFilter>
                label={t("dataModel.filter.fields")}
                value={fields}
                options={FIELD_FILTERS.map((id) => ({ id, label: t(`dataModel.fields.${id}`) }))}
                onChange={setFields}
              />
              <Tick
                label={`${t("dataModel.filter.developer")} (${t("dataModel.filter.developerHint")})`}
                checked={developer}
                onChange={() => setDeveloper(!developer)}
              />
              <fieldset className="space-y-1">
                <legend className="text-text-muted">{t("dataModel.filter.entities")}</legend>
                {ENTITY_KINDS.map((kind) => (
                  <Tick
                    key={kind}
                    label={t(`dataModel.kind.${kind}`)}
                    checked={entityKinds.has(kind)}
                    onChange={() => setEntityKinds(toggled(entityKinds, kind))}
                  />
                ))}
              </fieldset>
              <fieldset className="space-y-1">
                <legend className="text-text-muted">{t("dataModel.filter.connections")}</legend>
                {CONNECTION_KINDS.map((kind) => (
                  <Tick
                    key={kind}
                    label={t(`dataModel.connection.${kind}`)}
                    checked={connectionKinds.has(kind)}
                    onChange={() => setConnectionKinds(toggled(connectionKinds, kind))}
                  />
                ))}
              </fieldset>
            </div>
          </details>
        </aside>
        {view === "map" ? (
          <ModelMap
            model={shown}
            names={names}
            fieldsOf={fieldsOf}
            developer={developer}
            picked={picked}
            onPick={setPicked}
            goTo={goTo}
          />
        ) : (
          <ModelList {...shared} model={shown} fieldsOf={fieldsOf} developer={developer} />
        )}
        {entity && (
          <EntityDetails
            {...shared}
            entity={entity}
            onOnlyThis={() => {
              setNeighbours(true);
              setChosen(new Set([entity.id]));
            }}
            onClose={() => setPicked(null)}
          />
        )}
        {connection && (
          <ConnectionDetails {...shared} connection={connection} onClose={() => setPicked(null)} />
        )}
      </div>
    </section>
  );
}

function Tick({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}
