"use client";

import type { TemplateView } from "@crm/core/canvas";
import {
  type CanvasDefinition,
  type CanvasForEditor,
  type CanvasPlace,
  emptyDefinition,
  isContainer,
  isFormCanvas,
} from "@crm/core/canvas/model";
import { PLAIN_STATE } from "@crm/core/canvas/rules";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { fitCanvas } from "./actions";
import type { ModuleLayout } from "./create-dialog";
import { CanvasEditor, type EditorDesign } from "./editor/editor";
import { FullScreen } from "./full-screen";
import { dropImport, heldImport } from "./import-store";
import { type ModuleFacts, useModuleFacts } from "./module-facts";
import { designName } from "./names";
import {
  READY_LISTS,
  READY_PAGES,
  type ReadyId,
  readyLayout,
  readyListOf,
  readyPage,
} from "./ready-pages";
import { CanvasList, type CanvasRow, firstField } from "./render/list-view";
import { fixedStore } from "./render/store";
import { CanvasSheet } from "./render/view";
import { useSampleParts, useSampleRecords } from "./sample";
import type { People } from "./types";

function Loading() {
  const t = useUiTranslations();
  return (
    <FullScreen className="items-center justify-center">
      <Spinner label={t("canvas.editor.loading")} />
    </FullScreen>
  );
}

/** A stored design in the editor. */
export function OpenDesign({
  orgSlug,
  design,
  people,
  openRule,
  layouts = [],
  mode,
  initialView,
  initialViews,
}: {
  orgSlug: string;
  design: CanvasForEditor;
  people: People;
  openRule?: string;
  layouts?: readonly ModuleLayout[];
  mode?: string;
  initialView?: string;
  initialViews?: readonly TemplateView[];
}) {
  const t = useUiTranslations();
  const facts = useModuleFacts(design.module);
  if (!facts) return <Loading />;
  const { id, revision, definition, kind, module, layoutId, listStyle } = design;
  return (
    <CanvasEditor
      orgSlug={orgSlug}
      facts={facts}
      people={people}
      openRule={openRule}
      layouts={layouts}
      mode={mode}
      initialView={initialView}
      initialViews={initialViews}
      design={{
        id,
        revision,
        name: designName(t, design),
        place: { kind, module, layoutId, listStyle },
        definition,
      }}
    />
  );
}

/** The gallery of a new design, and the editor with what was chosen there. */
export function NewDesign({
  orgSlug,
  place,
  people,
  layouts,
}: {
  orgSlug: string;
  place: CanvasPlace;
  people: People;
  layouts: readonly ModuleLayout[];
}) {
  const t = useUiTranslations();
  const facts = useModuleFacts(place.module);
  const records = useSampleRecords(place.module, place.kind === "list" ? 3 : 1);
  const [design, setDesign] = useState<EditorDesign | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dropped, setDropped] = useState(0);
  const [reading, setReading] = useState(() => heldImport() !== null);
  useEffect(() => {
    const held = heldImport();
    if (!held) return;
    if (held.place.kind !== place.kind) {
      dropImport();
      setReading(false);
      return;
    }
    let open = true;
    fitCanvas(orgSlug, place, held.definition)
      .catch(() => null)
      .then((result) => {
        if (!open) return;
        dropImport();
        setReading(false);
        if (result?.ok) {
          setDropped(result.value.dropped);
          setDesign({
            id: null,
            revision: 0,
            name: held.name.slice(0, 80),
            place,
            definition: result.value.definition,
          });
        } else setProblem(result?.message ?? t("common.error"));
      });
    return () => {
      open = false;
    };
  }, [orgSlug, place, t]);
  if (!facts || reading) return <Loading />;
  if (design)
    return (
      <>
        <CanvasEditor
          orgSlug={orgSlug}
          facts={facts}
          people={people}
          design={design}
          layouts={layouts}
        />
        {dropped ? (
          <div role="status" className="canvas-import-note">
            {t("canvas.import.dropped", { count: dropped })}
            <button type="button" onClick={() => setDropped(0)}>
              {t("common.actions.close")}
            </button>
          </div>
        ) : null}
      </>
    );
  return (
    <Gallery
      orgSlug={orgSlug}
      place={place}
      facts={facts}
      records={records}
      problem={problem}
      onChoose={(definition) => setDesign({ id: null, revision: 0, name: "", place, definition })}
    />
  );
}

function Gallery({
  orgSlug,
  place,
  facts,
  records,
  problem,
  onChoose,
}: {
  orgSlug: string;
  place: CanvasPlace;
  facts: ModuleFacts;
  records: ReturnType<typeof useSampleRecords>;
  problem: string | null;
  onChoose: (definition: CanvasDefinition) => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const { listStyle } = place;
  const rows = useSampleParts(facts, records, place.kind);
  const cards = useMemo(() => {
    const ids: readonly ReadyId[] =
      place.kind === "home"
        ? ["blank"]
        : isFormCanvas(place.kind) || place.kind === "print"
          ? ["plain", "blank"]
          : [...(listStyle ? READY_LISTS : READY_PAGES), "blank"];
    return ids.map((id) => ({
      id,
      definition: listStyle
        ? readyListOf(id, facts, listStyle)
        : place.kind === "detail"
          ? readyPage(id, facts)
          : id === "plain"
            ? readyLayout(isFormCanvas(place.kind) ? "form" : "print", facts)
            : emptyDefinition(place),
    }));
  }, [facts, listStyle, place]);
  return (
    <FullScreen>
      <header className="ce-top">
        <span className="ce-badge">
          {t(listStyle ? `canvas.styles.${listStyle}` : `canvas.kinds.${place.kind}`)}
          {place.kind === "home" ? null : ` · ${display.getModulePlural(place.module)}`}
        </span>
        <span className="grow" />
        <Link
          href={`/crm/${orgSlug}/settings/canvas?tab=${place.kind}`}
          className="ce-preview text-inherit!"
        >
          {t("common.actions.close")}
        </Link>
      </header>
      <main className="ce-gallery">
        <h1>{t("canvas.gallery.title")}</h1>
        <p>{t("canvas.gallery.hint")}</p>
        {problem ? (
          <p role="alert" className="ce-problem">
            {problem}
          </p>
        ) : null}
        <ul>
          {cards.map(({ id, definition }) => (
            <li key={id}>
              <Thumb definition={definition} rows={rows} facts={facts} listStyle={listStyle} />
              <h2>{t(`canvas.ready.names.${id}`)}</h2>
              <p>{t(`canvas.ready.about.${id}`)}</p>
              <Button
                size="sm"
                aria-label={t("canvas.gallery.useOf", { name: t(`canvas.ready.names.${id}`) })}
                onPress={() => onChoose(definition)}
              >
                {t("canvas.gallery.use")}
              </Button>
            </li>
          ))}
        </ul>
      </main>
    </FullScreen>
  );
}

/** The design itself, drawn small. */
function Thumb({
  definition,
  rows,
  facts,
  listStyle,
}: {
  definition: CanvasDefinition;
  rows: readonly CanvasRow[];
  facts: ModuleFacts;
  listStyle: CanvasPlace["listStyle"];
}) {
  const language = useUiLanguage();
  const store = useMemo(() => fixedStore(definition), [definition]);
  const first = rows[0];
  return (
    <div
      className="ce-thumb"
      inert
      aria-hidden
      data-list={listStyle ?? undefined}
      data-empty={!definition.root.length || undefined}
    >
      <div>
        {listStyle ? (
          <CanvasList
            store={store}
            rows={rows.map((row) => ({ ...row, state: PLAIN_STATE }))}
            language={language}
            listStyle={listStyle}
            label=""
            columnLabel={(column) => {
              const name = isContainer(column) ? firstField(definition.nodes, column) : null;
              return facts.fields.find((field) => field.apiName === name)?.label ?? "";
            }}
          />
        ) : first ? (
          <CanvasSheet store={store} parts={first.parts} language={language} />
        ) : null}
      </div>
    </div>
  );
}
