"use client";

import type { Draft } from "@crm/core/canvas/build";
import type { CanvasDefinition } from "@crm/core/canvas/model";
import { PLAIN_STATE } from "@crm/core/canvas/rules";
import {
  argumentValues,
  COMPONENT_SHEET,
  type ComponentDefinition,
  type ComponentPlace,
  type ComponentProblem,
  componentProblems,
  componentStatus,
  elementsOf,
  emptyComponent,
  namesOf,
  type OpenedComponent,
  type OpenedFrom,
  stableText,
  UI_COMPONENT_LIMITS,
  type UiComponent,
} from "@crm/core/ui-components/model";
import {
  Blocks,
  CalendarDays,
  Database,
  Hash,
  Layers,
  List,
  ListChecks,
  Play,
  Redo2,
  SquareCheck,
  SquareMousePointer,
  Table2,
  TextCursorInput,
  TriangleAlert,
  Undo2,
  Variable,
  WrapText,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUnsavedWork } from "@/lib/api/client/unsaved-work";
import { useModuleScreens } from "@/lib/made-modules-context";
import { contrastProblems } from "@/modules/canvas/editor/contrast-check";
import { TextBox } from "@/modules/canvas/editor/controls";
import { IconButton } from "@/modules/canvas/editor/editor";
import { Inspector } from "@/modules/canvas/editor/inspector";
import { partLabel } from "@/modules/canvas/editor/labels";
import { ComponentsPanel, Item, LayersPanel } from "@/modules/canvas/editor/left-panel";
import { type DragStart, Stage } from "@/modules/canvas/editor/stage";
import { EditorStore } from "@/modules/canvas/editor/store";
import { clipOf, slotFor, typeOf } from "@/modules/canvas/editor/tree";
import { useEditorKeys } from "@/modules/canvas/editor/use-editor-keys";
import { FullScreen } from "@/modules/canvas/full-screen";
import type { ModuleFacts } from "@/modules/canvas/module-facts";
import type { Failure } from "@/modules/functions/result";
import { saveComponentDraft } from "./actions";
import { ComponentView, useDesignParts } from "./component-view";
import { QueriesPanel, VariablesPanel } from "./data-panels";
import { ElementProperties } from "./element-properties";
import { PlacesDialog } from "./places-dialog";
import { PublishDialog, VersionsDialog } from "./publish-dialogs";
import { FAILED, Refusal } from "./refusal";
import {
  freshElement,
  NEW_ELEMENTS,
  type NewElement,
  TEMPLATES,
  type TemplateId,
  templateOf,
  themedComponentDesign,
} from "./templates";
import type { Named, StoredQueryChoice } from "./types";
import "./component-editor.css";

/** A component belongs to no module, so the designer has no fields or lists to offer. */
export const NO_FACTS: ModuleFacts = {
  ...{ module: "", nameField: "", fields: [], standard: [], sections: [] },
  ...{ cardFields: [], lists: [], actions: [], blocks: [] },
};
const TABS = [
  { id: "components", Icon: Blocks },
  { id: "layers", Icon: Layers },
  { id: "queries", Icon: Database },
  { id: "variables", Icon: Variable },
] as const;
type Tab = (typeof TABS)[number]["id"];
const ICONS: Record<NewElement, typeof Blocks> = {
  ...{ text: TextCursorInput, textarea: WrapText, number: Hash, date: CalendarDays },
  ...{ checkbox: SquareCheck, select: ListChecks, table: Table2, list: List },
  button: SquareMousePointer,
};

export function ComponentEditor({
  orgSlug,
  component,
  places: placed,
  stored,
  users,
  profiles,
}: {
  orgSlug: string;
  component: UiComponent;
  places: readonly ComponentPlace[];
  stored: readonly StoredQueryChoice[];
  users: readonly Named[];
  /** Without the one of the administrators, who see everything. */
  profiles: readonly Named[];
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const screens = useModuleScreens();
  const [saved, setSaved] = useState(component);
  const start = component.draft ?? component.published ?? emptyComponent();
  const [store] = useState(() => new EditorStore(themedComponentDesign(start), COMPONENT_SHEET));
  const { selected, canUndo, canRedo, ...snapshot } = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    store.snapshot,
  );
  // This kind of sheet has no rules and no parts that somebody may not see.
  const design = snapshot.definition as CanvasDefinition;
  const [queries, setQueries] = useState(start.queries);
  const [variables, setVariables] = useState(start.variables);
  const [name, setName] = useState(component.name);
  const [description, setDescription] = useState(component.description);
  const [tab, setTab] = useState<Tab>("components");
  const [trial, setTrial] = useState<OpenedComponent | null>(null);
  const [places, setPlaces] = useState(placed);
  const [dialog, setDialog] = useState<"publish" | "versions" | "places" | null>(null);
  const [begun, setBegun] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [said, setSaid] = useState("");
  const dragRef = useRef<((start: DragStart, event: PointerEvent) => void) | null>(null);
  const [from] = useState<OpenedFrom>({ kind: "trial", id: component.id });

  const definition = useMemo<ComponentDefinition>(
    () => ({ version: 1, explicitColors: true, design, queries, variables }),
    [design, queries, variables],
  );
  const written = stableText([name.trim(), description.trim(), definition]);
  const kept = useMemo(() => {
    const definition = saved.draft ?? saved.published ?? emptyComponent();
    return stableText([
      saved.name,
      saved.description,
      { ...definition, explicitColors: true, design: themedComponentDesign(definition) },
    ]);
  }, [saved]);
  const dirty = written !== kept;
  useUnsavedWork(dirty);
  useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);

  const problems = useMemo(() => componentProblems(definition), [definition]);
  const contrast = useMemo(() => contrastProblems(design), [design]);
  const label = useCallback(
    (id: string | null) => {
      const part = id ? store.get().nodes[id] : undefined;
      return part ? partLabel(part, NO_FACTS, t, language) : "";
    },
    [language, store, t],
  );
  const parts = useDesignParts(definition, orgSlug);
  const rows = useMemo(() => [{ id: "", label: "", parts, state: PLAIN_STATE }], [parts]);
  const modules = useMemo(
    () =>
      screens
        .map(({ apiName }) => ({ id: apiName as string, label: display.getModulePlural(apiName) }))
        .sort((a, b) => a.label.localeCompare(b.label, language)),
    [screens, display, language],
  );

  const add = useCallback(
    (draft: Draft, text: string) => {
      const source = clipOf([draft]);
      const type = typeOf(source);
      if (!type) return;
      const slot = slotFor(store.get(), store.kind, type, store.snapshot().selected);
      const id = store.insert(source, slot);
      setSaid(t(id ? "canvas.said.added" : "canvas.said.refused", { name: text }));
    },
    [store, t],
  );
  const onDropped = useCallback(
    (text: string, done: boolean) =>
      setSaid(t(done ? "canvas.said.placed" : "canvas.said.refused", { name: text })),
    [t],
  );
  const take = (next: ComponentDefinition) => {
    store.replace(themedComponentDesign(next));
    setQueries(next.queries);
    setVariables(next.variables);
  };
  const input = { name: name.trim(), description: description.trim(), definition };
  const save = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    setFailure(null);
    const result = await saveComponentDraft(orgSlug, saved.id, saved.revision, input).catch(
      () => FAILED,
    );
    setBusy(false);
    if (!result.ok) return setFailure(result);
    setSaved(result.value);
    toast({ variant: "success", title: t("uiBuilder.saved") });
  };
  const close = () => {
    router.push(`/crm/${orgSlug}/settings/ui-builder`);
    router.refresh();
  };
  const { onKeyDown, onWindowKeyDown } = useEditorKeys({
    ...{ store, selected, label, setSaid },
    save: () => void save(),
    leavePreview: trial ? () => setTrial(null) : null,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of the choice is what is told
  useEffect(() => {
    if (selected) setSaid(t("canvas.said.chosen", { name: label(selected) }));
  }, [selected]);

  const showProblem = ({ part }: ComponentProblem) => {
    setTrial(null);
    setDialog(null);
    if (part) store.select(part);
    else setTab("queries");
  };
  const taken = () => new Set(namesOf(definition).map((item) => item.name));
  const first = problems[0];
  return (
    <FullScreen onKeyDown={onWindowKeyDown}>
      <header className="ce-top">
        <span className="ce-badge">
          {t("uiBuilder.title")} ·{" "}
          {t(`uiBuilder.statuses.${dirty ? "unsaved" : componentStatus(saved)}`)}
        </span>
        <div className="ce-tools">
          <IconButton
            label={t("canvas.editor.undo")}
            off={!canUndo || trial !== null}
            onClick={() => store.undo()}
          >
            <Undo2 aria-hidden />
          </IconButton>
          <IconButton
            label={t("canvas.editor.redo")}
            off={!canRedo || trial !== null}
            onClick={() => store.redo()}
          >
            <Redo2 aria-hidden />
          </IconButton>
          <button
            type="button"
            className="ce-preview"
            aria-pressed={trial !== null}
            onClick={() =>
              setTrial(
                trial
                  ? null
                  : {
                      ...{ name, definition },
                      arguments: argumentValues(
                        variables,
                        Object.fromEntries(variables.map((item) => [item.name, item.sample])),
                      ),
                    },
              )
            }
          >
            <Play aria-hidden /> {t("uiBuilder.try")}
          </button>
          <button type="button" className="ce-preview" onClick={() => setDialog("places")}>
            {t("uiBuilder.places.open", { count: places.length })}
          </button>
          <button
            type="button"
            className="ce-preview"
            disabled={!saved.version}
            onClick={() => setDialog("versions")}
          >
            {t("uiBuilder.versions.title")}
          </button>
        </div>
        {first && design.root.length ? (
          <button type="button" className="ce-weak" onClick={() => setDialog("publish")}>
            <TriangleAlert aria-hidden />{" "}
            {t("uiBuilder.problems.count", { count: problems.length })}
          </button>
        ) : null}
        <input
          className="ce-name"
          aria-label={t("uiBuilder.name")}
          maxLength={UI_COMPONENT_LIMITS.name}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          size="sm"
          variant="secondary"
          isDisabled={!dirty || !name.trim()}
          isPending={busy}
          onPress={() => void save()}
        >
          {t("uiBuilder.saveDraft")}
        </Button>
        <Button size="sm" isDisabled={busy || !name.trim()} onPress={() => setDialog("publish")}>
          {t("uiBuilder.publish.open")}
        </Button>
        <IconButton
          label={t("common.actions.close")}
          onClick={() => (dirty ? setLeaving(true) : close())}
        >
          <X aria-hidden />
        </IconButton>
      </header>
      {failure ? (
        <div className="ui-builder-refusal">
          <Refusal failure={failure} />
        </div>
      ) : null}
      <div className="ce-main" data-preview={trial ? true : undefined}>
        {trial ? (
          <main className="ce-scroller" aria-label={t("uiBuilder.try")}>
            <p className="ui-builder-trial">{t("uiBuilder.trialHint")}</p>
            <div className="ce-sheet ui-builder-sheet">
              <ComponentView
                orgSlug={orgSlug}
                from={from}
                opened={trial}
                onClose={() => setTrial(null)}
              />
            </div>
          </main>
        ) : (
          <>
            <nav className="ce-rail" aria-label={t("canvas.editor.panels")}>
              {TABS.map(({ id, Icon }) => (
                <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                  <Icon aria-hidden width={18} height={18} />
                  {t(`uiBuilder.panels.${id}`)}
                </button>
              ))}
            </nav>
            <aside className="ce-left" aria-label={t(`uiBuilder.panels.${tab}`)}>
              {tab === "components" ? (
                <ComponentsPanel store={store} onAdd={add} dragRef={dragRef}>
                  {NEW_ELEMENTS.map((kind) => {
                    const Icon = ICONS[kind];
                    return (
                      <Item
                        key={kind}
                        label={t(`uiBuilder.elements.${kind}`)}
                        icon={<Icon aria-hidden width={18} height={18} />}
                        draft={() => freshElement(kind, taken())}
                        onAdd={add}
                        dragRef={dragRef}
                      />
                    );
                  })}
                </ComponentsPanel>
              ) : tab === "layers" ? (
                <LayersPanel
                  store={store}
                  facts={NO_FACTS}
                  onKeyDown={onKeyDown}
                  definition={design}
                />
              ) : tab === "queries" ? (
                <QueriesPanel
                  orgSlug={orgSlug}
                  definition={definition}
                  stored={stored}
                  onChange={setQueries}
                />
              ) : (
                <VariablesPanel definition={definition} onChange={setVariables} />
              )}
            </aside>
            <div className="ui-builder-stage">
              {!design.root.length && !begun ? (
                <Beginning
                  onChoose={(id) => {
                    if (id) take(templateOf(id, stored));
                    setBegun(true);
                  }}
                />
              ) : (
                <Stage
                  store={store}
                  facts={NO_FACTS}
                  rows={rows}
                  listStyle={null}
                  zoom={1}
                  width={null}
                  preview={false}
                  onKeyDown={onKeyDown}
                  onDropped={onDropped}
                  dragRef={dragRef}
                />
              )}
            </div>
            <aside className="ce-right" aria-label={t("canvas.editor.inspector")}>
              <Inspector
                store={store}
                part={selected ? design.nodes[selected] : undefined}
                facts={NO_FACTS}
                listStyle={null}
                problems={contrast}
                elementProperties={(part) => (
                  <ElementProperties
                    part={part}
                    queries={queries}
                    stored={stored}
                    modules={modules}
                    inputs={elementsOf(design).flatMap(({ element }) =>
                      element.kind === "input" ? [element.key] : [],
                    )}
                    onChange={(element, key) => store.patch(part.id, { element }, key)}
                  />
                )}
              />
              {selected ? null : (
                <div className="ce-fields">
                  <TextBox
                    label={t("uiBuilder.description")}
                    long
                    value={description}
                    maxLength={UI_COMPONENT_LIMITS.description}
                    onChange={setDescription}
                  />
                  <p className="ce-hint">
                    {t("uiBuilder.apiName")}: <code>{component.apiName}</code>
                  </p>
                </div>
              )}
            </aside>
          </>
        )}
      </div>
      <p id="canvas-editor-help" className="sr-only">
        {t("canvas.editor.help")}
      </p>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      {leaving ? (
        <ConfirmDialog
          isOpen
          title={t("canvas.leave.title")}
          message={t("canvas.leave.message")}
          confirmLabel={t("canvas.leave.confirm")}
          cancelLabel={t("canvas.leave.stay")}
          tone="danger"
          onOpenChange={(open) => !open && setLeaving(false)}
          onConfirm={close}
        />
      ) : null}
      {dialog === "publish" ? (
        <PublishDialog
          orgSlug={orgSlug}
          saved={saved}
          input={input}
          problems={problems}
          onProblem={showProblem}
          onPublished={(next) => {
            setSaved(next);
            setDialog(null);
            setFailure(null);
            toast({
              ...{ variant: "success", title: t("uiBuilder.published", { number: next.version }) },
            });
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "versions" ? (
        <VersionsDialog
          orgSlug={orgSlug}
          id={saved.id}
          users={users}
          onChoose={(old) => {
            take(old);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "places" ? (
        <PlacesDialog
          orgSlug={orgSlug}
          id={saved.id}
          name={saved.name}
          variables={saved.published?.variables ?? null}
          places={places}
          profiles={profiles}
          modules={modules}
          onChanged={setPlaces}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </FullScreen>
  );
}

/** What an empty component can start with; `null` is the blank sheet. */
function Beginning({ onChoose }: { onChoose: (id: TemplateId | null) => void }) {
  const t = useUiTranslations();
  return (
    <section className="ce-gallery" aria-label={t("uiBuilder.begin.title")}>
      <h1>{t("uiBuilder.begin.title")}</h1>
      <p>{t("uiBuilder.begin.hint")}</p>
      <ul>
        {([...TEMPLATES, "blank"] as const).map((id) => (
          <li key={id}>
            <h2>{t(`uiBuilder.begin.${id}.name`)}</h2>
            <p>{t(`uiBuilder.begin.${id}.about`)}</p>
            <Button
              size="sm"
              aria-label={t("canvas.gallery.useOf", { name: t(`uiBuilder.begin.${id}.name`) })}
              onPress={() => onChoose(id === "blank" ? null : id)}
            >
              {t("canvas.gallery.use")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
